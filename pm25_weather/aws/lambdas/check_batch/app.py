import hashlib
import json
import os
import re
import uuid

import boto3
from botocore.exceptions import ClientError

s3 = boto3.client("s3")
states = boto3.client("stepfunctions")
missing = {"404", "NoSuchKey", "NotFound"}
conflict = {"409", "412", "ConditionalRequestConflict", "PreconditionFailed"}
terminal = {"SUCCEEDED", "FAILED", "TIMED_OUT", "ABORTED"}


def get_json(bucket, key):
    try:
        obj = s3.get_object(Bucket=bucket, Key=key)
    except ClientError as exc:
        if exc.response["Error"]["Code"] in missing:
            return None, None
        raise
    with obj["Body"] as body:
        return json.load(body), obj["ETag"]


def hash_source(bucket, key, etag=None):
    request = {"Bucket": bucket, "Key": key}
    if etag is not None:
        request["IfMatch"] = '"' + etag.strip('"') + '"'
    obj = s3.get_object(**request)
    digest = hashlib.sha256()
    with obj["Body"] as body:
        for chunk in iter(lambda: body.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest(), obj["ETag"].strip('"')


def acquire_year(bucket, year, execution, run_id):
    key = f"pipeline-locks/year={year}.json"
    lock, etag = get_json(bucket, key)
    if etag is not None and not isinstance(lock, dict):
        raise ValueError("Invalid publication lock. Review it before retrying.")
    if lock is not None:
        if lock.get("execution") == execution:
            if lock.get("phase") == "checking" and lock.get("run_id") == run_id:
                return True
            raise ValueError("This execution has already entered publication. Review its receipt before replay.")
        try:
            owner = states.describe_execution(executionArn=lock["execution"])["status"]
        except states.exceptions.ExecutionDoesNotExist:
            # Standard workflow history can expire after an execution ends.
            owner = "EXPIRED_HISTORY"
        if owner not in terminal | {"EXPIRED_HISTORY"}:
            return False
        if lock.get("phase") not in ("checking", "published"):
            raise ValueError("Previous publication outcome is uncertain. Reconcile its receipt before retrying.")

    condition = {"IfMatch": etag} if etag else {"IfNoneMatch": "*"}
    try:
        body = json.dumps({"execution": execution, "run_id": run_id, "phase": "checking"})
        s3.put_object(Bucket=bucket, Key=key, Body=body.encode(), ContentType="application/json", **condition)
        return True
    except ClientError as exc:
        if exc.response["Error"]["Code"] in conflict:
            return False
        raise


def invalid_input(event, reason):
    return {**event, "check": {"status": "INVALID_INPUT", "reason": reason}}


def handler(event, context):
    if not isinstance(event, dict):
        return invalid_input({}, "Input must be a JSON object")
    bucket = event.get("bucket") or os.environ.get("DATA_BUCKET")
    key = event.get("source_key")
    execution = event.get("pipeline_execution_arn")
    if not isinstance(bucket, str) or not bucket.strip():
        return invalid_input(event, "bucket is required")
    if not isinstance(key, str):
        return invalid_input(event, "source_key is required")
    match = re.fullmatch(r"incoming/pm25/year=(20\d{2})/([^/]+\.(?:csv|xlsx))", key, re.I)
    if not match:
        return invalid_input(event, "Invalid source_key format or year mismatch")
    if not isinstance(execution, str) or not execution.startswith("arn:") or ":execution:" not in execution:
        return invalid_input(event, "Step Functions execution context is required")
    year = match.group(1)
    run_id = str(uuid.uuid5(uuid.NAMESPACE_URL, execution))
    if not acquire_year(bucket, year, execution, run_id):
        return {**event, "check": {"status": "WAIT_FOR_YEAR"}}
    try:
        digest, etag = hash_source(bucket, key)
    except ClientError as exc:
        if exc.response["Error"]["Code"] in missing:
            return invalid_input(event, "Source file does not exist in S3")
        raise

    marker = f"curated/pm25_weather/year={year}/_SUCCESS.json"
    event_identity = hashlib.sha256((key + "\0" + etag).encode()).hexdigest()
    result_key = f"pipeline-results/year={year}/{event_identity}.json"
    previous_result, _ = get_json(bucket, result_key)
    if previous_result:
        if (previous_result.get("outcome") not in ("PUBLISHED", "DUPLICATE_SKIPPED")
                or previous_result.get("source_sha256") != digest):
            raise ValueError("Source event result does not match the raw object")
        return {
            **event, "bucket": bucket, "batch_id": year, "source_etag": etag, "source_sha256": digest,
            "run_id": None, "check": {"status": "ALREADY_PROCESSED", "outcome": "EVENT_ALREADY_HANDLED",
                                      "previous_outcome": previous_result["outcome"], "result_key": result_key},
        }
    saved, _ = get_json(bucket, marker)
    published_digest = None
    if saved and saved.get("status") == "SUCCESS":
        if str(saved.get("year")) != year:
            raise ValueError("Published marker year mismatch")
    target = f"{os.environ.get('GLUE_DATABASE', 'pm25_weather')}.{os.environ.get('GLUE_TABLE', 'pm25_weather_iceberg')}"
    if (saved and saved.get("status") == "SUCCESS" and saved.get("table") == target
            and str(saved.get("receipt_key", "")).startswith(f"iceberg-publish-receipts/year={year}/")):
        published_digest = saved.get("source_sha256")
        if not published_digest:
            previous_key = saved.get("source_key")
            previous_etag = saved.get("source_etag")
            if not isinstance(previous_key, str) or not re.fullmatch(
                rf"incoming/pm25/year={year}/[^/]+\.(?:csv|xlsx)", previous_key, re.I
            ) or not previous_etag:
                raise ValueError("Published marker has no verifiable source identity")
            published_digest, _ = hash_source(bucket, previous_key, previous_etag)
        if not re.fullmatch(r"[0-9a-f]{64}", published_digest):
            raise ValueError("Published SHA-256 is invalid")

    duplicate = digest == published_digest
    if duplicate:
        result = {"outcome": "DUPLICATE_SKIPPED", "source_key": key, "source_etag": etag,
                  "source_sha256": digest, "execution": execution, "batch_id": year}
        s3.put_object(Bucket=bucket, Key=result_key, Body=json.dumps(result).encode(), ContentType="application/json")
    return {
        **event,
        "bucket": bucket,
        "batch_id": year,
        "source_etag": etag,
        "source_sha256": digest,
        "run_id": None if duplicate else run_id,
        "check": {
            "status": "ALREADY_PROCESSED" if duplicate else "NOT_PROCESSED",
            "marker_key": marker,
            "result_key": result_key,
            **({"outcome": "DUPLICATE_SKIPPED"} if duplicate else {}),
        },
    }
