"""Publish one verified year to Iceberg with an S3 lock and a recoverable receipt."""
import hashlib
import json
import os
import re
import sys
import uuid
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from time import perf_counter

import boto3
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
import pyiceberg
from botocore.exceptions import ClientError
from pyiceberg.catalog import load_catalog
from pyiceberg.exceptions import CommitFailedException
from pyiceberg.expressions import EqualTo
from pyiceberg.schema import Schema
from pyiceberg.types import DateType, DoubleType, IntegerType, NestedField, StringType

SCHEMA = pa.schema([
    ("station_id", pa.string()), ("date", pa.date32()), ("pm25", pa.float64()),
    ("temperature_2m_mean", pa.float64()), ("weather_code", pa.int32()),
    ("wind_speed_10m_max", pa.float64()), ("wind_direction_10m_dominant", pa.float64()),
    ("precipitation_sum", pa.float64()), ("precipitation_hours", pa.float64()),
    ("relative_humidity_2m_mean", pa.float64()), ("weather_description", pa.string()),
    ("lat", pa.float64()), ("lon", pa.float64()), ("year", pa.string()), ("month", pa.string()),
])
PARTITIONS = ("year", "month")
DATA_SCHEMA = pa.schema(list(SCHEMA)[:-2])
MIB = 1024 * 1024
MAX_STAGED_BYTES = 32 * MIB
MAX_DECODED_BYTES = 128 * MIB
MAX_ROWS = 500_000
MAX_FILES = 512
HEX = re.compile(r"[a-f0-9]{64}")
NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


@dataclass(frozen=True)
class Publication:
    bucket: str
    year: str
    execution: str
    run_id: str
    source_key: str
    source_etag: str
    source_sha256: str
    manifest_key: str
    parquet_keys: tuple
    rows: int

    @classmethod
    def from_event(cls, event, bucket):
        year = str(event.get("batch_id", ""))
        execution = event.get("pipeline_execution_arn", "")
        run_id = event.get("run_id")
        if not re.fullmatch(r"20\d{2}", year):
            raise ValueError("INVALID_DATASET_YEAR")
        if not isinstance(execution, str) or not re.fullmatch(r"arn:[\w-]+:states:[\w-]+:\d{12}:execution:[^:]+:[^:]+", execution):
            raise ValueError("INVALID_EXECUTION_ARN")
        if run_id != str(uuid.uuid5(uuid.NAMESPACE_URL, execution)):
            raise ValueError("INVALID_RUN_ID")
        source_key = event.get("source_key", "")
        etag = event.get("source_etag", "")
        sha = event.get("source_sha256", "")
        if (event.get("bucket") != bucket or not isinstance(source_key, str)
                or not re.fullmatch(rf"incoming/pm25/year={year}/[^/]+\.(?:xlsx|csv)", source_key, re.I)
                or "\\" in source_key or not isinstance(etag, str) or not re.fullmatch(r"[\w-]{1,128}", etag)
                or not isinstance(sha, str) or not HEX.fullmatch(sha)):
            raise ValueError("INVALID_SOURCE_IDENTITY")
        verify = event.get("verify") or {}
        transform = event.get("transform") or {}
        base = f"staging/pm25_weather/year={year}/run_id={run_id}/"
        manifest_key = base + "manifest.json"
        parquet_prefix = base + "parquet/"
        keys = verify.get("parquet_keys")
        rows = verify.get("verified_rows")
        if (verify.get("status") != "PASSED" or transform.get("status") != "PASSED"
                or verify.get("manifest_key") != manifest_key or transform.get("manifest_key") != manifest_key
                or verify.get("staging_prefix") != parquet_prefix or transform.get("staging_prefix") != parquet_prefix
                or type(rows) is not int or not 0 < rows <= MAX_ROWS
                or not isinstance(keys, list) or not 0 < len(keys) <= MAX_FILES
                or keys != transform.get("parquet_keys")):
            raise ValueError("INVALID_VERIFIED_INPUT")
        pattern = re.compile(re.escape(parquet_prefix) + rf"year={year}/month=(0[1-9]|1[0-2])/[^/\\]+\.parquet")
        if any(not isinstance(key, str) or not pattern.fullmatch(key) or ".." in key for key in keys):
            raise ValueError("INVALID_STAGING_KEY")
        if len(set(keys)) != len(keys):
            raise ValueError("DUPLICATE_STAGING_KEYS")
        return cls(bucket, year, execution, run_id, source_key, etag, sha, manifest_key, tuple(keys), rows)

    @property
    def lock_key(self):
        return f"pipeline-locks/year={self.year}.json"

    @property
    def receipt_key(self):
        return f"iceberg-publish-receipts/year={self.year}/run_id={self.run_id}.json"


@contextmanager
def timed(req, phase):
    start = perf_counter()
    try:
        yield
    finally:
        print(json.dumps({"kind": "publication_timing", "run_id": req.run_id,
                          "phase": phase, "elapsed_ms": round((perf_counter() - start) * 1000, 2)}))


def get_bytes(s3, bucket, key, limit):
    obj = s3.get_object(Bucket=bucket, Key=key)
    with obj["Body"] as body:
        if obj["ContentLength"] > limit:
            raise ValueError("INVALID_STAGING_SIZE")
        data = body.read(limit + 1)
    if len(data) > limit or len(data) != obj["ContentLength"]:
        raise ValueError("INVALID_STAGING_SIZE")
    return data, obj["ETag"]


def verify_source(s3, req):
    source = s3.get_object(Bucket=req.bucket, Key=req.source_key, IfMatch=f'"{req.source_etag}"')
    digest = hashlib.sha256()
    with source["Body"] as body:
        for chunk in iter(lambda: body.read(MIB), b""):
            digest.update(chunk)
    if source["ETag"].strip('"') != req.source_etag or digest.hexdigest() != req.source_sha256:
        raise ValueError("INVALID_SOURCE_IDENTITY")


def manifest_identity(s3, req, event):
    data, _ = get_bytes(s3, req.bucket, req.manifest_key, MIB)
    manifest = json.loads(data)
    if (manifest.get("status") != "STAGED" or str(manifest.get("year")) != req.year
            or manifest.get("run_id") != req.run_id
            or manifest.get("staging_prefix") != event["verify"]["staging_prefix"]
            or manifest.get("parquet_keys") != list(req.parquet_keys)
            or manifest.get("partition_columns") != list(PARTITIONS)
            or manifest.get("metrics", {}).get("joined_rows") != req.rows):
        raise ValueError("INVALID_STAGING_MANIFEST")
    return hashlib.sha256(data).hexdigest()


def read_owned_lock(s3, req):
    data, etag = get_bytes(s3, req.bucket, req.lock_key, 8192)
    lock = json.loads(data)
    if ((lock.get("execution"), lock.get("run_id")) != (req.execution, req.run_id)
            or lock.get("phase") not in ("checking", "publishing")):
        raise ValueError("INVALID_PUBLICATION_LOCK_OWNER")
    return lock, etag


def read_staging(s3, req):
    compressed_left, decoded_left, total_rows = MAX_STAGED_BYTES, MAX_DECODED_BYTES, 0
    frames = []
    for key in req.parquet_keys:
        month = key.rsplit("/", 2)[1].split("=", 1)[1]
        blob, _ = get_bytes(s3, req.bucket, key, compressed_left)
        compressed_left -= len(blob)
        parquet = pq.ParquetFile(pa.BufferReader(blob))
        fields = parquet.schema_arrow
        if (len(fields) != len(DATA_SCHEMA) or set(fields.names) != set(DATA_SCHEMA.names)
                or any(fields.field(f.name).type != f.type for f in DATA_SCHEMA)):
            raise ValueError("INVALID_PARQUET_SCHEMA")
        total_rows += parquet.metadata.num_rows
        decoded_left -= sum(parquet.metadata.row_group(i).total_byte_size for i in range(parquet.num_row_groups))
        if total_rows > req.rows or decoded_left < 0:
            raise ValueError("INVALID_STAGING_SIZE")
        frame = parquet.read(columns=DATA_SCHEMA.names)
        frames.append(pa.Table.from_arrays(
            [frame[name] for name in DATA_SCHEMA.names]
            + [pa.repeat(pa.scalar(value, pa.string()), len(frame)) for value in (req.year, month)],
            schema=SCHEMA,
        ))
    incoming = pa.concat_tables(frames)
    if len(incoming) != req.rows:
        raise ValueError("INVALID_VERIFIED_ROW_COUNT")
    return incoming


def station_days(frame):
    return set(zip(frame["station_id"].to_pylist(), frame["date"].to_pylist(), strict=True))


def validate_rows(incoming, year):
    if any(incoming[name].null_count for name in ("station_id", "date", "pm25", "year", "month")):
        raise ValueError("INVALID_DATASET_VALUES")
    if pc.any(pc.equal(pc.utf8_trim_whitespace(incoming["station_id"]), "")).as_py():
        raise ValueError("INVALID_DATASET_VALUES")
    if pc.any(pc.or_(pc.invert(pc.is_finite(incoming["pm25"])), pc.less(incoming["pm25"], 0))).as_py():
        raise ValueError("INVALID_DATASET_VALUES")
    if pc.any(pc.not_equal(pc.strftime(incoming["date"], format="%Y"), year)).as_py():
        raise ValueError("WRONG_YEAR")
    if pc.any(pc.not_equal(pc.strftime(incoming["date"], format="%m"), incoming["month"])).as_py():
        raise ValueError("INVALID_DATASET_MONTH")
    keys = station_days(incoming)
    if len(keys) != len(incoming):
        raise ValueError("DUPLICATE_STATION_DAY")


def validate_table(table):
    schema = table.schema()
    partition = [(schema.find_field(f.source_id).name, f.name, str(f.transform)) for f in table.spec().fields]
    actual = [(f.name, f.field_type, f.required) for f in schema.fields]
    expected = [(f.name, f.field_type, f.required) for f in iceberg_schema().fields]
    if (table.metadata.format_version != 2 or actual != expected
            or partition != [(name, name, "identity") for name in PARTITIONS]
            or len(table.metadata.partition_specs) != 1
            or table.properties.get("write.object-storage.enabled") != "false"
            or table.properties.get("write.format.default", "parquet") != "parquet"
            or table.properties.get("write.parquet.compression-codec") != "zstd"):
        raise ValueError("INVALID_ICEBERG_TABLE_CONTRACT")


def iceberg_schema():
    types = {pa.string(): StringType(), pa.date32(): DateType(),
             pa.int32(): IntegerType(), pa.float64(): DoubleType()}
    return Schema(*(NestedField(i, f.name, types[f.type], required=not f.nullable)
                    for i, f in enumerate(SCHEMA, start=1)))


def committed_snapshot(table, tags, rows):
    """Match a final data snapshot on the current branch, never a delete-only snapshot."""
    snapshot = table.current_snapshot()
    while snapshot is not None:
        summary = snapshot.summary
        if (summary and all(summary.get(key) == value for key, value in tags.items())
                and summary.get("added-records") == str(rows)):
            return snapshot
        snapshot = table.snapshot_by_id(snapshot.parent_snapshot_id) if snapshot.parent_snapshot_id is not None else None
    return None


def publish_year(table, s3, req, lock, etag, tags, incoming, context):
    year_filter = EqualTo("year", req.year)
    if context and context.get_remaining_time_in_millis() < 10_000:
        raise TimeoutError("INSUFFICIENT_PUBLICATION_TIME")
    s3.put_object(Bucket=req.bucket, Key=req.lock_key, IfMatch=etag, ContentType="application/json",
                  Body=json.dumps({**lock, "phase": "publishing"}).encode())
    try:
        with timed(req, "iceberg_write_commit"):
            table.overwrite(incoming, overwrite_filter=year_filter, snapshot_properties=tags)
    except CommitFailedException:
        # PyIceberg handles rebase for definite conflicts. A failed attempt can
        # still have committed if the response was lost, so only reconcile here.
        table.refresh()
        if snapshot := committed_snapshot(table, tags, req.rows):
            return snapshot
        raise
    table.refresh()
    return committed_snapshot(table, tags, req.rows)


def write_receipt(s3, req, database, table_name, snapshot, manifest_sha256):
    receipt = {
        "status": "COMMITTED", "publisher": "lambda-pyiceberg", "year": req.year,
        "run_id": req.run_id, "rows": req.rows, "database": database, "table": table_name,
        "manifest_key": req.manifest_key, "manifest_sha256": manifest_sha256,
        "source_sha256": req.source_sha256, "source_etag": req.source_etag,
        "execution_arn": req.execution, "snapshot_id": str(snapshot.snapshot_id),
        "committed_at": datetime.fromtimestamp(snapshot.timestamp_ms / 1000, timezone.utc).isoformat(),
    }
    with timed(req, "receipt"):
        try:
            s3.put_object(Bucket=req.bucket, Key=req.receipt_key, IfNoneMatch="*", ContentType="application/json",
                          Body=json.dumps(receipt).encode())
        except ClientError as exc:
            if exc.response["Error"]["Code"] not in ("412", "PreconditionFailed"):
                raise
            existing, _ = get_bytes(s3, req.bucket, req.receipt_key, MIB)
            if json.loads(existing) != receipt:
                raise ValueError("INVALID_EXISTING_PUBLISH_RECEIPT") from exc
    return {**receipt, "receipt_key": req.receipt_key}


def publish(event, context, s3, catalog, bucket, database, table_name):
    req = Publication.from_event(event, bucket)
    with timed(req, "source_and_manifest"):
        lock, etag = read_owned_lock(s3, req)
        verify_source(s3, req)
        digest = manifest_identity(s3, req, event)
    tags = {"pm25.run-id": req.run_id, "pm25.execution": req.execution, "pm25.year": req.year,
            "pm25.manifest-sha256": digest, "pm25.source-sha256": req.source_sha256}
    with timed(req, "catalog"):
        table = catalog.load_table((database, table_name))
        validate_table(table)
    if lock["phase"] == "checking":
        with timed(req, "read"):
            incoming = read_staging(s3, req)
        with timed(req, "validation"):
            validate_rows(incoming, req.year)
        snapshot = publish_year(table, s3, req, lock, etag, tags, incoming, context)
    else:
        snapshot = committed_snapshot(table, tags, req.rows)
    if snapshot is None:
        raise RuntimeError("PUBLICATION_OUTCOME_UNCONFIRMED")
    return {**write_receipt(s3, req, database, table_name, snapshot, digest),
            "recovered": lock["phase"] == "publishing"}


def handler(event, context):
    bucket = os.environ["DATA_BUCKET"]
    database = os.environ["GLUE_DATABASE"]
    table = os.environ["GLUE_TABLE"]
    if not NAME.fullmatch(database) or not NAME.fullmatch(table):
        raise ValueError("INVALID_PUBLICATION_TARGET")
    print(json.dumps({"kind": "publication_invocation", "run_id": event.get("run_id"),
                      "request_id": getattr(context, "aws_request_id", None)}))
    catalog = load_catalog("publisher", type="glue", **{"py-io-impl": "pyiceberg.io.pyarrow.PyArrowFileIO"})
    s3 = boto3.client("s3")
    if event == {"deployment_probe": "iceberg-readiness"}:
        target = catalog.load_table((database, table))
        validate_table(target)
        if not target.location().startswith(f"s3://{bucket}/"):
            raise ValueError("INVALID_PUBLICATION_TARGET")
        if "IfMatch" not in s3.meta.service_model.operation_model("PutObject").input_shape.members:
            raise RuntimeError("Conditional S3 writes unavailable")
        return {"status": "READY", "python": ".".join(map(str, sys.version_info[:3])),
                "pyiceberg": pyiceberg.__version__, "pyarrow": pa.__version__,
                "snapshot_id": str(target.metadata.current_snapshot_id)}
    return publish(event, context, s3, catalog, bucket, database, table)
