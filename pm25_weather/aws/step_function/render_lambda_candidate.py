"""Render a full candidate ASL definition locally. No deployment is performed."""
import argparse
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent


def render(arn):
    if not re.fullmatch(r"arn:[\w-]+:lambda:[\w-]+:\d{12}:function:publish_iceberg(?::[A-Za-z0-9_-]+)?", arn):
        raise ValueError("Provide the ARN of publish_iceberg, optionally with a version or alias.")
    baseline = json.loads((ROOT / "state_machine.json").read_text(encoding="utf-8"))
    replacement = json.loads((ROOT / "publish_iceberg.lambda.json").read_text(encoding="utf-8"))
    replacement["Arguments"]["FunctionName"] = arn
    baseline["States"]["PublishIceberg"] = replacement
    return baseline


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--function-arn", required=True)
    cli.add_argument("--output", required=True, type=Path)
    args = cli.parse_args()
    if args.output.resolve() == ROOT / "state_machine.json":
        cli.error("Choose a separate file for the candidate.")
    args.output.write_text(json.dumps(render(args.function_arn), indent=2) + "\n", encoding="utf-8")
