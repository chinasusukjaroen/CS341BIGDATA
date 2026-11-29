"""AWS Lambda handler: archive source and validation report for NOT_PASSED batches."""
import json, re
from datetime import datetime, timezone
import boto3
s3 = boto3.client('s3')

def handler(event, context):
    validation = event.get('validation') or {}
    if validation.get('status') != 'NOT_PASSED':
        raise ValueError('quarantine_batch requires validation.status=NOT_PASSED')
    bucket, source_key, year = event.get('bucket'), event.get('source_key'), str(event.get('batch_id', ''))
    if not bucket or not re.fullmatch(r'20\d{2}', year): raise ValueError('Missing bucket/batch_id')
    if not re.fullmatch(rf'incoming/pm25/year={year}/[^/]+\.(xlsx|csv)', source_key or '', re.I):
        raise ValueError('Invalid source_key')
    report_key = validation.get('report_key')
    if not report_key or not report_key.startswith(f'quality/pm25/year={year}/'):
        raise ValueError('Invalid quality report key')
    run_id = re.sub(r'[^A-Za-z0-9_-]', '_', str(event.get('run_id') or 'manual'))[:100]
    prefix = f'quarantine/pm25/year={year}/{run_id}/'
    source_dst = prefix + 'source.' + source_key.rsplit('.', 1)[-1].lower()
    report_dst = prefix + 'quality_report.json'
    # CopyObject failures are infrastructure errors; let Step Functions retry.
    # Copying to the same destination is idempotent for retry of the same run.
    s3.copy_object(Bucket=bucket, Key=source_dst, CopySource={'Bucket': bucket, 'Key': source_key})
    s3.copy_object(Bucket=bucket, Key=report_dst, CopySource={'Bucket': bucket, 'Key': report_key})
    result = {'status': 'QUARANTINED', 'batch_id': year, 'run_id': event.get('run_id'),
              'reason_codes': validation.get('errors', []),
              'excluded_station_ids': validation.get('excluded_station_ids', []),
              'quarantine_source_key': source_dst, 'quarantine_report_key': report_dst,
              'quarantined_at': datetime.now(timezone.utc).isoformat()}
    return {**event, 'quarantine': result}

