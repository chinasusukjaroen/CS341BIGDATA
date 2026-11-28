"""Update the existing PM2.5 pipeline without recreating its storage or Glue job."""
import argparse
import base64
from datetime import datetime, timezone
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.request import urlopen
import zipfile

import boto3
from botocore.exceptions import ClientError

ROOT = Path(__file__).resolve().parent
FUNCTIONS = ROOT / "aws/lambdas"
UPDATED = ("check_batch", "validate_batch", "finalize_iceberg")
PUBLISHER = "publish_iceberg"
MIB = 1024 * 1024
RULE = "pm25-weather-incoming"
SNAPSHOT = "iceberg-before.json"
NOT_FOUND = {"ResourceNotFoundException", "NoSuchKey", "NotFound", "404"}


def write_json(path, value):
    path.write_text(json.dumps(value, default=str, indent=2) + "\n", encoding="utf-8")


def stored(s3, bucket, key):
    with s3.get_object(Bucket=bucket, Key=key)["Body"] as body:
        return json.load(body)


def objects(s3, bucket, prefix):
    return (item["Key"] for page in s3.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=prefix)
            for item in page.get("Contents", ()))


def ingress_objects(s3, bucket):
    return {item["Key"]: {"etag": item["ETag"], "modified": item["LastModified"].isoformat()}
            for page in s3.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix="incoming/pm25/")
            for item in page.get("Contents", ()) if not item["Key"].endswith("/")}


def ready_archive(events, name, rule):
    archive = events.describe_archive(ArchiveName=name)
    pattern = json.loads(archive.get("EventPattern", "{}"))
    # EventBridge adds a filter to exclude replayed events from archives.
    if pattern.get("replay-name") == [{"exists": False}]:
        pattern.pop("replay-name")
    bus = events.describe_event_bus(Name=rule.get("EventBusName", "default"))["Arn"]
    if (archive["State"] != "ENABLED" or archive.get("EventSourceArn") != bus
            or pattern != json.loads(rule["EventPattern"]) or archive.get("RetentionDays") != 1):
        raise RuntimeError("The EventBridge archive must be enabled and match the ingestion rule on the existing bus.")
    return {"archive_arn": archive["ArchiveArn"], "bus_arn": bus, "rule_arn": rule["Arn"]}


def resume_ingress(events, s3, bucket, directory):
    path = directory / "ingress-window.json"
    journal = json.loads(path.read_text(encoding="utf-8"))
    if "resumed_at" not in journal:
        events.enable_rule(Name=RULE)
        deadline = time.monotonic() + 30
        while events.describe_rule(Name=RULE)["State"] != "ENABLED":
            if time.monotonic() >= deadline:
                raise RuntimeError("Unable to confirm EventBridge was restored.")
            time.sleep(2)
        journal["resumed_at"] = datetime.now(timezone.utc).isoformat()
        ended = datetime.fromisoformat(journal["resumed_at"])
        started = datetime.fromisoformat(journal["paused_at"])
        after = ingress_objects(s3, bucket)
        journal["pending"] = [key for key, item in after.items()
                              if item != journal["before"].get(key)
                              or started <= datetime.fromisoformat(item["modified"]) <= ended]
        journal["removed"] = [key for key in journal["before"] if key not in after]
        write_json(path, journal)
    if journal["pending"] or journal["removed"]:
        if not journal.get("archive_arn"):
            raise RuntimeError("Ingress changed during migration without an EventBridge archive.")
        if "replay_arn" not in journal:
            start = datetime.fromisoformat(journal["paused_at"])
            end = datetime.fromisoformat(journal["resumed_at"])
            # EventBridge recommends allowing ten minutes for delayed archive delivery.
            while (datetime.now(timezone.utc) - end).total_seconds() < 600:
                time.sleep(min(15, max(1, 600 - (datetime.now(timezone.utc) - end).total_seconds())))
            name = "pm25-cutover-" + start.strftime("%Y%m%d%H%M%S")
            replay = events.start_replay(ReplayName=name, EventSourceArn=journal["archive_arn"],
                                         EventStartTime=start, EventEndTime=end,
                                         Destination={"Arn": journal["bus_arn"], "FilterArns": [journal["rule_arn"]]})
            journal["replay_arn"] = replay["ReplayArn"]
            write_json(path, journal)
        name = journal["replay_arn"].rsplit("/", 1)[-1]
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            state = events.describe_replay(ReplayName=name)["State"]
            if state == "COMPLETED":
                break
            if state in ("FAILED", "CANCELLED"):
                raise RuntimeError(f"EventBridge archive replay ended in {state}.")
            time.sleep(5)
        else:
            raise TimeoutError("EventBridge archive replay has yet to complete.")
    return {"eventbridge": "ENABLED", "raw_arrivals": len(journal["pending"]),
            "raw_removals": len(journal["removed"]), "archive_replay": journal.get("replay_arn")}


def table_metadata(glue, s3, database, table, bucket):
    catalog = glue.get_table(DatabaseName=database, Name=table)["Table"]
    location = catalog["Parameters"]["metadata_location"]
    prefix = f"s3://{bucket}/"
    if not location.startswith(prefix):
        raise RuntimeError("Catalog metadata is outside the configured production bucket.")
    return stored(s3, bucket, location[len(prefix):])


def assert_quiescent(sfn, s3, args):
    active = sfn.list_executions(stateMachineArn=args.state_machine_arn, statusFilter="RUNNING", maxResults=1)
    if active["executions"]:
        raise RuntimeError("Active production execution. Migration stopped.")
    for key in objects(s3, args.bucket, "pipeline-locks/"):
        if not re.fullmatch(r"pipeline-locks/year=20\d{2}\.json", key):
            continue
        lock = stored(s3, args.bucket, key)
        if lock.get("phase") not in ("checking", "published"):
            raise RuntimeError(f"Unresolved publication lock {key}. Migration stopped.")
        if not lock.get("execution") or not lock.get("run_id"):
            raise RuntimeError(f"Invalid lock identity in {key}.")
        try:
            if sfn.describe_execution(executionArn=lock["execution"])["status"] in ("RUNNING", "PENDING_REDRIVE"):
                raise RuntimeError(f"Active owner for {key}.")
        except sfn.exceptions.ExecutionDoesNotExist:
            # A known safe phase can outlive Step Functions history retention.
            pass


def backup_publication(s3, glue, args, directory):
    metadata = table_metadata(glue, s3, args.database, args.table, args.bucket)
    write_json(directory / SNAPSHOT, metadata)
    records = []
    for key in objects(s3, args.bucket, "curated/pm25_weather/"):
        match = re.fullmatch(r"curated/pm25_weather/year=(20\d{2})/_SUCCESS\.json", key)
        if not match:
            continue
        marker = stored(s3, args.bucket, key)
        year = match.group(1)
        if marker.get("status") != "SUCCESS" or str(marker.get("year")) != year:
            raise RuntimeError(f"Invalid success marker for {year}.")
        receipt_key = marker.get("receipt_key", "")
        if not receipt_key.startswith(f"iceberg-publish-receipts/year={year}/"):
            raise RuntimeError(f"Missing Iceberg receipt for {year}.")
        receipt = stored(s3, args.bucket, receipt_key)
        if (receipt.get("status") != "COMMITTED" or str(receipt.get("year")) != year
                or receipt.get("run_id") != marker.get("run_id") or receipt.get("rows") != marker.get("verified_rows")):
            raise RuntimeError(f"Receipt differs from the success marker for {year}.")
        if not marker.get("source_sha256"):
            s3.head_object(Bucket=args.bucket, Key=marker["source_key"], IfMatch='"' + marker["source_etag"].strip('"') + '"')
        records.append({"year": year, "marker": marker, "receipt": receipt})
    write_json(directory / "published-years.json", records)
    print(json.dumps({"preflight": "passed", "snapshot_id": str(metadata["current-snapshot-id"]),
                      "published_years": [r["year"] for r in records], "backup": str(directory)}), flush=True)
    return metadata["current-snapshot-id"]


def read_config(client, name):
    try:
        return client.get_function_configuration(FunctionName=name)
    except client.exceptions.ResourceNotFoundException:
        return None


def download(url):
    with urlopen(url, timeout=30) as response:
        return response.read()


def backup_functions(client, definition, directory):
    arns = sorted({state["Arguments"]["FunctionName"] for state in definition["States"].values()
                   if "FunctionName" in state.get("Arguments", {})})
    arns += [PUBLISHER]
    configurations = {}
    for arn in arns:
        parts = arn.split(":")
        name = parts[6] if len(parts) >= 7 else arn
        qualifier = {"Qualifier": parts[7]} if len(parts) > 7 else {}
        try:
            function = client.get_function(FunctionName=name, **qualifier)
        except client.exceptions.ResourceNotFoundException:
            if name == PUBLISHER:
                continue
            raise
        config = function["Configuration"]
        write_json(directory / f"{name}.config.json", config)
        versions = [v["Version"] for page in client.get_paginator("list_versions_by_function").paginate(FunctionName=name) for v in page["Versions"]]
        write_json(directory / f"{name}.versions.json", versions)
        if name in UPDATED or name == PUBLISHER:
            (directory / f"{name}.before.zip").write_bytes(download(function["Code"]["Location"]))
        configurations[name] = config
    return configurations


def zip_function(name, dest):
    directory = FUNCTIONS / name
    with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as bundle:
        for item in sorted(directory.rglob("*")):
            relative = item.relative_to(directory)
            if (not item.is_file() or "__pycache__" in relative.parts or item.suffix == ".pyc"
                    or (item.name == "RECORD" and ".dist-info" in str(relative))):
                continue
            info = zipfile.ZipInfo(relative.as_posix(), (2020, 1, 1, 0, 0, 0))
            info.external_attr = 0o644 << 16
            bundle.writestr(info, item.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)


def layer_and_zip_size(client, path, config):
    with zipfile.ZipFile(path) as archive:
        size = sum(f.file_size for f in archive.infolist())
    for layer in (config or {}).get("Layers", ()):
        details = client.get_layer_version_by_arn(Arn=layer["Arn"])
        with zipfile.ZipFile(io.BytesIO(download(details["Content"]["Location"]))) as archive:
            size += sum(f.file_size for f in archive.infolist())
    if size > 250 * MIB:
        raise RuntimeError(f"Package and layers exceed 250 MiB ({size} bytes).")
    return size


def sha256(data):
    return base64.b64encode(hashlib.sha256(data).digest()).decode()


def ensure_version(client, name):
    current = client.get_function_configuration(FunctionName=name)
    fields = ("CodeSha256", "Runtime", "Handler", "Role", "MemorySize", "Timeout", "Environment",
              "Layers", "Architectures", "TracingConfig", "VpcConfig", "KMSKeyArn", "EphemeralStorage", "LoggingConfig")
    def signature(config):
        return tuple(config.get(field) for field in fields)
    for page in client.get_paginator("list_versions_by_function").paginate(FunctionName=name):
        for item in page["Versions"]:
            if (item["Version"] != "$LATEST" and item["CodeSha256"] == current["CodeSha256"]
                    and signature(client.get_function_configuration(FunctionName=name, Qualifier=item["Version"])) == signature(current)):
                return item["Version"]
    return client.publish_version(FunctionName=name, CodeSha256=current["CodeSha256"],
                                  RevisionId=current["RevisionId"])["Version"]


def ensure_publisher(client, s3, args, role, package):
    current = read_config(client, PUBLISHER)
    exact_size = layer_and_zip_size(client, package, current)
    data = package.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    key = f"deployments/publish_iceberg/{digest}.zip"
    try:
        artifact = s3.head_object(Bucket=args.bucket, Key=key)
    except ClientError as error:
        if error.response["Error"]["Code"] not in NOT_FOUND:
            raise
        s3.put_object(Bucket=args.bucket, Key=key, Body=data, IfNoneMatch="*", Metadata={"sha256": digest})
        artifact = s3.head_object(Bucket=args.bucket, Key=key)
    if artifact["ContentLength"] != len(data) or artifact.get("Metadata", {}).get("sha256") != digest:
        raise RuntimeError("S3 package is inconsistent with the built artifact.")
    configuration = {"Runtime": "python3.13", "Handler": "app.handler", "Role": role, "MemorySize": 1024, "Timeout": 120,
                     "Environment": {"Variables": {"DATA_BUCKET": args.bucket, "GLUE_DATABASE": args.database, "GLUE_TABLE": args.table}}}
    if current is None:
        client.create_function(FunctionName=PUBLISHER, **configuration, Architectures=["x86_64"],
                               Code={"S3Bucket": args.bucket, "S3Key": key})
        client.get_waiter("function_active_v2").wait(FunctionName=PUBLISHER)
        print("Created Lambda publish_iceberg.", flush=True)
    else:
        if current.get("Architectures") != ["x86_64"] or current.get("PackageType") != "Zip":
            raise RuntimeError("An existing publisher has an incompatible deployment format.")
        if current["CodeSha256"] != sha256(data):
            client.update_function_code(FunctionName=PUBLISHER, S3Bucket=args.bucket, S3Key=key, RevisionId=current["RevisionId"])
            client.get_waiter("function_updated_v2").wait(FunctionName=PUBLISHER)
            current = client.get_function_configuration(FunctionName=PUBLISHER)
        if any(current.get(field) != value for field, value in configuration.items()):
            client.update_function_configuration(FunctionName=PUBLISHER, RevisionId=current["RevisionId"], **configuration)
            client.get_waiter("function_updated_v2").wait(FunctionName=PUBLISHER)
    version = ensure_version(client, PUBLISHER)
    proof = client.invoke(FunctionName=PUBLISHER, Qualifier=version, InvocationType="RequestResponse",
                          Payload=b'{"deployment_probe":"iceberg-readiness"}')
    with proof["Payload"] as response:
        result = json.load(response)
    if proof.get("FunctionError") or result.get("status") != "READY" or result.get("pyiceberg") != "0.12.0" or result.get("pyarrow") != "26.0.1":
        raise RuntimeError(f"Publisher runtime readiness failed: {result.get('errorType')}: {result.get('errorMessage')}")
    print(json.dumps({"runtime_proof": result, "version": version, "zip_bytes": len(data),
                      "uncompressed_with_layers": exact_size, "artifact_key": key}), flush=True)
    return version


def refs(definition):
    return {name: state["Arguments"]["FunctionName"] for name, state in definition["States"].items()
            if "FunctionName" in state.get("Arguments", {})}


def render(live, arn, versions):
    target = json.loads((ROOT / "aws/step_function/state_machine.json").read_text(encoding="utf-8"))
    _, partition, _, region, account, *_ = arn.split(":")
    old = refs(live)
    for state, fn in refs(target).items():
        name = fn.split(":")[6]
        target["States"][state]["Arguments"]["FunctionName"] = (
            f"arn:{partition}:lambda:{region}:{account}:function:{name}:{versions[name]}"
            if name in versions else old[state])
    return target


def stage_code(client, name, path):
    current = client.get_function_configuration(FunctionName=name)
    data = path.read_bytes()
    if current["CodeSha256"] != sha256(data):
        client.update_function_code(FunctionName=name, ZipFile=data, RevisionId=current["RevisionId"])
        client.get_waiter("function_updated_v2").wait(FunctionName=name)
    return ensure_version(client, name)


def validate(sfn, definition):
    data = sfn.validate_state_machine_definition(definition=json.dumps(definition), type="STANDARD", severity="WARNING")
    if data["result"] != "OK":
        raise RuntimeError("State Machine definition is invalid: " + json.dumps(data["diagnostics"]))


def set_definition(sfn, args, definition, expected_definition=None):
    validate(sfn, definition)
    current = sfn.describe_state_machine(stateMachineArn=args.state_machine_arn)
    observed = json.loads(current["definition"])
    if expected_definition is not None and observed != expected_definition:
        raise RuntimeError("State Machine changed since the migration snapshot.")
    if observed != definition:
        sfn.update_state_machine(stateMachineArn=args.state_machine_arn, definition=json.dumps(definition))
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            if json.loads(sfn.describe_state_machine(stateMachineArn=args.state_machine_arn)["definition"]) == definition:
                return
            time.sleep(2)
        raise RuntimeError("Unable to verify the updated State Machine.")


def migrate(args):
    clients = boto3.Session(region_name=args.region)
    sfn, s3, glue, events, client = (clients.client(name) for name in ("stepfunctions", "s3", "glue", "events", "lambda"))
    live = sfn.describe_state_machine(stateMachineArn=args.state_machine_arn)
    definition = json.loads(live["definition"])
    assert_quiescent(sfn, s3, args)
    found = events.list_targets_by_rule(Rule=RULE)["Targets"]
    if len(found) != 1 or found[0]["Arn"] != args.state_machine_arn:
        raise RuntimeError("EventBridge rule does not route exclusively to the configured workflow.")
    rule = events.describe_rule(Name=RULE)
    if rule["State"] != "ENABLED":
        raise RuntimeError("The production EventBridge rule is already disabled. Verify prior migration state.")
    routes = events.list_rule_names_by_target(TargetArn=args.state_machine_arn)
    if routes.get("NextToken") or any(
            name != RULE and events.describe_rule(Name=name)["State"] != "DISABLED"
            for name in routes["RuleNames"]):
        raise RuntimeError("A second EventBridge route can still start this workflow.")
    if read_config(client, "quarantine_batch") is None:
        raise RuntimeError("The production quarantine function must already exist.")
    archive = ready_archive(events, args.ingress_archive, rule) if args.ingress_archive else {}
    directory = args.backup_dir
    directory.mkdir(mode=0o700, parents=True, exist_ok=False)
    write_json(directory / "state-machine-before.json", live)
    write_json(directory / "eventbridge-before.json", {"rule": rule, "targets": found})
    snapshot_before = backup_publication(s3, glue, args, directory)
    functions = backup_functions(client, definition, directory)
    package = directory / "publish_iceberg.zip"
    subprocess.run([sys.executable, "-B", str(FUNCTIONS / PUBLISHER / "package.py"), str(package)], check=True)
    for name in UPDATED:
        zip_function(name, directory / f"{name}.zip")
        layer_and_zip_size(client, directory / f"{name}.zip", functions[name])
    validate(sfn, render(definition, args.state_machine_arn, {name: "1" for name in (*UPDATED, PUBLISHER)}))
    version = ensure_publisher(client, s3, args, functions["check_batch"]["Role"], package)

    assert_quiescent(sfn, s3, args)
    started = datetime.now(timezone.utc)
    write_json(directory / "ingress-window.json",
               {"paused_at": started.isoformat(), "before": ingress_objects(s3, args.bucket), **archive})
    events.disable_rule(Name=RULE)
    defer_events = False
    try:
        time.sleep(5)
        if events.describe_rule(Name=RULE)["State"] != "DISABLED":
            raise RuntimeError("EventBridge did not pause.")
        assert_quiescent(sfn, s3, args)
        if table_metadata(glue, s3, args.database, args.table, args.bucket)["current-snapshot-id"] != snapshot_before:
            raise RuntimeError("Production Iceberg snapshot changed during preparation.")
        # Freeze old Lambda bindings before touching $LATEST. Manual starts that
        # use either workflow definition can only see a complete contract.
        for state, arn in refs(definition).items():
            parts = arn.split(":")
            if parts[6] in UPDATED and (len(parts) == 7 or parts[7] == "$LATEST"):
                definition["States"][state]["Arguments"]["FunctionName"] = ":".join(parts[:7]) + ":" + ensure_version(client, parts[6])
        write_json(directory / "state-machine-rollback.json", definition)
        set_definition(sfn, args, definition, expected_definition=json.loads(live["definition"]))
        time.sleep(12)
        assert_quiescent(sfn, s3, args)
        versions = {name: stage_code(client, name, directory / f"{name}.zip") for name in UPDATED}
        versions[PUBLISHER] = version
        target = render(definition, args.state_machine_arn, versions)
        write_json(directory / "state-machine-candidate.json", target)
        assert_quiescent(sfn, s3, args)
        if table_metadata(glue, s3, args.database, args.table, args.bucket)["current-snapshot-id"] != snapshot_before:
            raise RuntimeError("Production Iceberg snapshot changed before cutover.")
        set_definition(sfn, args, target, expected_definition=definition)
        write_json(directory / "deployed.json", {"versions": versions, "state_machine_arn": args.state_machine_arn})
        defer_events = args.hold_events
        print(json.dumps({"migration": "verified", "versions": versions, "events_held": defer_events}), flush=True)
    finally:
        if not defer_events:
            print(json.dumps(resume_ingress(events, s3, args.bucket, directory)), flush=True)


def parse_args():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--state-machine-arn", default=os.environ.get("STATE_MACHINE_ARN"), required=not os.environ.get("STATE_MACHINE_ARN"))
    cli.add_argument("--bucket", default=os.environ.get("S3_BUCKET", os.environ.get("S3_BUCKET_NAME", "pm25-weather")))
    cli.add_argument("--database", default=os.environ.get("GLUE_DATABASE", "pm25_weather"))
    cli.add_argument("--table", default=os.environ.get("ICEBERG_TABLE", "pm25_weather_iceberg"))
    cli.add_argument("--backup-dir", type=Path, required=True)
    cli.add_argument("--hold-events", action="store_true", help="Keep EventBridge paused for the authorized smoke test.")
    cli.add_argument("--ingress-archive", help="Enabled EventBridge archive with the same S3 ingestion filter.")
    args = cli.parse_args()
    if not re.fullmatch(r"arn:[\w-]+:states:[\w-]+:\d{12}:stateMachine:[A-Za-z0-9_-]+", args.state_machine_arn):
        cli.error("Provide an unqualified State Machine ARN.")
    if args.hold_events and not args.ingress_archive:
        cli.error("--hold-events requires an EventBridge archive for ingestion events.")
    args.region = args.state_machine_arn.split(":")[3]
    return args


if __name__ == "__main__":
    migrate(parse_args())
