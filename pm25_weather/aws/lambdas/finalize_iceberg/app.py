"""Finalize a successful Glue or Lambda publication after verifying its receipt and row count.
IMPORTANT: serialize publications per year; no automatic replay after uncertain commit.
"""
import hashlib, json, os, re, time, uuid
from datetime import datetime, timezone
import boto3
s3=boto3.client('s3'); athena=boto3.client('athena')

def handler(event, context):
    bucket=event.get('bucket') or os.environ.get('BUCKET_NAME','pm25-weather')
    year=str(event.get('batch_id') or event.get('year') or '')
    run_id=str(event.get('run_id') or '')
    if not re.fullmatch(r'20\d{2}',year): raise ValueError('Invalid year')
    uuid.UUID(run_id)
    verify=event.get('verify') or {}
    if verify.get('status')!='PASSED': raise ValueError('Verify not PASSED')
    publication=event.get('publish_result')
    if publication is None and (event.get('glue_publish_result') or {}).get('JobRunState')!='SUCCEEDED':
        raise ValueError('Glue job not SUCCEEDED')
    if (not event.get('source_key') or not event.get('source_etag')
            or not re.fullmatch(r'[a-f0-9]{64}', event.get('source_sha256', ''))):
        raise ValueError('Missing source identity')
    lock_key=f'pipeline-locks/year={year}.json'
    lock_object=s3.get_object(Bucket=bucket,Key=lock_key)
    with lock_object['Body'] as body:
        lock=json.load(body)
    if (lock.get('execution'),lock.get('run_id'),lock.get('phase'))!=(event.get('pipeline_execution_arn'),run_id,'publishing'):
        raise ValueError('Execution does not own an in-progress publication')
    receipt_key=f'iceberg-publish-receipts/year={year}/run_id={run_id}.json'
    receipt=json.loads(s3.get_object(Bucket=bucket,Key=receipt_key)['Body'].read())
    if (receipt.get('status')!='COMMITTED' or receipt.get('run_id')!=run_id
        or str(receipt.get('year'))!=year or receipt.get('rows')!=verify.get('verified_rows')
        or receipt.get('manifest_key')!=verify.get('manifest_key')):
        raise ValueError('Publication receipt mismatch')
    database=os.environ.get('GLUE_DATABASE','pm25_weather')
    table=os.environ.get('GLUE_TABLE','pm25_weather_iceberg')
    if publication is not None:
        expected = {
            'publisher': 'lambda-pyiceberg', 'database': database, 'table': table,
            'execution_arn': lock['execution'], 'source_sha256': event['source_sha256'],
            'source_etag': event['source_etag'],
        }
        if (not isinstance(publication, dict)
                or type(publication.get('recovered', False)) is not bool
                or {k: v for k, v in publication.items() if k != 'recovered'} != {**receipt, 'receipt_key': receipt_key}
                or any(receipt.get(key) != value for key, value in expected.items())
                or not re.fullmatch(r'[1-9]\d{0,18}', str(receipt.get('snapshot_id', '')))
                or not re.fullmatch(r'[a-f0-9]{64}', str(receipt.get('manifest_sha256', '')))
                or not receipt.get('committed_at')):
            raise ValueError('Invalid Lambda publication evidence')
    query=f'SELECT count(*) FROM "{database}"."{table}" WHERE year = \'{year}\''
    args={'QueryString':query,'QueryExecutionContext':{'Database':database},
          'ResultConfiguration':{'OutputLocation':os.environ.get('ATHENA_RESULTS_S3',f's3://{bucket}/athena-results/')}}
    if os.environ.get('ATHENA_WORKGROUP'): args['WorkGroup']=os.environ['ATHENA_WORKGROUP']
    qid=athena.start_query_execution(**args)['QueryExecutionId']
    while True:
        status=athena.get_query_execution(QueryExecutionId=qid)['QueryExecution']['Status']
        if status['State']=='SUCCEEDED': break
        if status['State'] in ('FAILED','CANCELLED'): raise RuntimeError(f'Athena post-publish failed: {status}')
        if context and context.get_remaining_time_in_millis()<15000: raise TimeoutError('Athena post-publish timed out')
        time.sleep(2)
    rows=athena.get_query_results(QueryExecutionId=qid,MaxResults=2)['ResultSet']['Rows']
    if len(rows)<2: raise ValueError('Athena returned no count')
    actual=int(rows[1]['Data'][0].get('VarCharValue','0'))
    if actual!=verify['verified_rows']:
        raise ValueError(f'Iceberg published count mismatch: {actual} != {verify["verified_rows"]}')
    marker_key=f'curated/pm25_weather/year={year}/_SUCCESS.json'
    marker={'status':'SUCCESS','year':year,'run_id':run_id,
            'source_key':event['source_key'],'source_etag':event['source_etag'],'source_sha256':event['source_sha256'],
            'table':f'{database}.{table}','verified_rows':actual,
            'receipt_key':receipt_key,'manifest_key':verify['manifest_key'],
            'athena_query_id':qid,'published_at':datetime.now(timezone.utc).isoformat()}
    if publication is not None:
        marker['snapshot_id'] = receipt['snapshot_id']
    s3.put_object(Bucket=bucket,Key=marker_key,Body=json.dumps(marker).encode(),ContentType='application/json')
    identity=hashlib.sha256((event['source_key']+'\0'+event['source_etag']).encode()).hexdigest()
    event_result={'outcome':'PUBLISHED','source_key':event['source_key'],'source_etag':event['source_etag'],
                  'source_sha256':event['source_sha256'],'execution':lock['execution'],'batch_id':year,
                  'receipt_key':receipt_key}
    s3.put_object(Bucket=bucket,Key=f'pipeline-results/year={year}/{identity}.json',
                  Body=json.dumps(event_result).encode(),ContentType='application/json')
    s3.put_object(Bucket=bucket,Key=lock_key,Body=json.dumps({**lock,'phase':'published'}).encode(),
                  ContentType='application/json', IfMatch=lock_object['ETag'])
    event['verify']={**verify,'publish_status':'PUBLISHED','marker_key':marker_key,
                     'curated_athena_query_id':qid}
    return event

