"""Constrained cantilever proposals and nominal screening for chat models."""

import argparse
import http.client
import json
import os
import re
import time
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlsplit

from cantilever import grid, screen, validate

REFERENCE = {
    "schema": "open3d/cantilever@1",
    "length": 80,
    "width": 24,
    "thickness": 6,
    "minThickness": 4,
    "maxThickness": 24,
    "step": 1,
    "force": 147.1,
    "young": 2400,
    "poisson": 0.33,
    "density": 1.24,
    "maxStress": 20,
    "maxDeflection": 2,
}

CASES = {
    "standard": REFERENCE,
    "stress": dict(REFERENCE, force=48, maxStress=6, maxDeflection=5),
    "fractional": dict(REFERENCE, force=32, step=0.5, maxDeflection=1),
}


def unique(items):
    result = {}
    for key, value in items:
        if key in result:
            raise ValueError("Duplicate field")
        result[key] = value
    return result


def parse_suggestion(doc, text):
    """Accept only a single JSON field with an exact number on the allowed grid."""
    validate(doc)
    if not isinstance(text, str) or len(text) > 1024:
        raise ValueError("Expected a small JSON object")
    fenced = re.fullmatch(
        r"```(?:json)?\s*(.+?)\s*```", text.strip(), re.IGNORECASE | re.DOTALL
    )
    if fenced:
        text = fenced[1]
    try:
        data = json.loads(
            text, object_pairs_hook=unique, parse_float=Decimal, parse_int=Decimal
        )
    except (ValueError, ArithmeticError, RecursionError):
        raise ValueError("Invalid proposal JSON") from None
    if type(data) is not dict or set(data) != {"thickness"}:
        raise ValueError("Only thickness may change")
    value = data["thickness"]
    if isinstance(value, Decimal) and value.is_finite():
        for t in grid(doc):
            if Decimal(str(t)) == value:
                return float(t)
    raise ValueError("Expected a grid value in mm")


def evaluate(doc, text):
    """Compare a proposal to the true minimum on this finite analytical grid."""
    validate(doc)
    minimum = next((t for t in grid(doc) if screen(doc, t)["analyticalPass"]), None)
    result = {
        "minimum": minimum,
        "valid": False,
        "analyticalPass": False,
        "optimal": False,
    }
    try:
        t = parse_suggestion(doc, text)
    except ValueError as exc:
        return dict(result, error=str(exc))
    row = screen(doc, t)
    return dict(
        result,
        valid=True,
        thickness=t,
        stress=row["stress"],
        deflection=row["deflection"],
        mass=row["mass"],
        analyticalPass=row["analyticalPass"],
        optimal=t == minimum,
    )


def table_prompt(doc):
    validate(doc)
    sizes = grid(doc)
    if len(sizes) > 50:
        raise ValueError("Table mode supports at most 50 thicknesses")
    lines = [
        "Choose one rectangular cantilever from the table.",
        f"Keep only rows with stress <= {doc['maxStress']} MPa AND deflection <= {doc['maxDeflection']} mm.",
        "Among those rows choose the lowest mass. If none qualify, choose the thickest row for checking.",
        "thickness_mm,mass_g,stress_MPa,deflection_mm",
    ]
    for t in sizes:
        row = screen(doc, t)
        lines.append(
            f"{t},{row['mass']:.6g},{row['stress']:.6g},{row['deflection']:.6g}"
        )
    lines.append(
        'Return only a JSON object with exactly one key "thickness" and a numeric value from the first column. No explanation.'
    )
    return "\n".join(lines)


def prompt(doc, measurements=None):
    """Give the model only validated design data and recomputed observations."""
    validate(doc)
    t = (
        doc["thickness"]
        if measurements is None
        else parse_suggestion(doc, json.dumps({"thickness": measurements}))
    )
    row = screen(doc, t)
    sample = {
        key: row[key] for key in ("thickness", "stress", "deflection", "analyticalPass")
    }
    return (
        "Select the smallest allowed thickness for a rectangular cantilever. "
        "It is fixed at -X with downward load F on the +X end. "
        "Length L, width b and thickness t are mm. Force is N, Young modulus E and stress are MPa. "
        "Use stress=6*F*L/(b*t^2) and deflection=4*F*L^3/(E*b*t^3). "
        "Both must be at or below their maxima. Only change thickness. "
        "Use minThickness + k*step with integer k >= 0 up to maxThickness. "
        "If infeasible, propose maxThickness for checking.\n"
        "Design "
        + json.dumps({k: doc[k] for k in REFERENCE}, separators=(",", ":"))
        + "\nNominal measurement "
        + json.dumps(sample, separators=(",", ":"))
        + '\nReturn only a JSON object with exactly one key "thickness" and a numeric value. No explanation.'
    )


def endpoint_parts(endpoint, remote):
    url = urlsplit(endpoint)
    local = url.hostname in ("127.0.0.1", "localhost", "::1")
    if (
        not url.hostname
        or url.username is not None
        or url.password is not None
        or url.query
        or url.fragment
        or url.scheme not in ("https", "http")
        or (not local and (url.scheme != "https" or not remote))
    ):
        raise ValueError("Use loopback or explicitly enable an HTTPS provider")
    return url


def complete(
    endpoint, model, message, *, remote=False, key=None, timeout=60, structured=False
):
    # Direct connection. No redirects, inherited proxies or automatic credential lookup.
    url = endpoint_parts(endpoint, remote)
    client = (
        http.client.HTTPSConnection
        if url.scheme == "https"
        else http.client.HTTPConnection
    )
    conn = client(url.hostname, port=url.port, timeout=timeout)
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = "Bearer " + key
    body = {
        "model": model,
        "messages": [{"role": "user", "content": message}],
        "max_tokens": 96,
        "temperature": 0,
        "stream": False,
    }
    if structured:
        body["response_format"] = {
            "type": "json_schema",
            "json_schema": {
                "name": "cantilever_proposal",
                "strict": True,
                "schema": {
                    "type": "object",
                    "properties": {"thickness": {"type": "number"}},
                    "required": ["thickness"],
                    "additionalProperties": False,
                },
            },
        }
    try:
        conn.request(
            "POST",
            url.path.rstrip("/") + "/chat/completions",
            json.dumps(body),
            headers,
        )
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError(f"Provider returned HTTP {response.status}")
        raw = response.read(65537)
        if len(raw) > 65536:
            raise ValueError("Provider response exceeds limit")
        return json.loads(raw)["choices"][0]["message"]["content"]
    finally:
        conn.close()


def benchmark(doc, ask, rounds=2, *, table=False):
    rows = []
    previous = None
    for _ in range(rounds):
        message = table_prompt(doc) if table else prompt(doc, previous)
        if rows and not rows[-1]["valid"]:
            message += "\nYour previous answer was rejected. " + rows[-1]["error"]
        elif rows:
            direction = "Reduce" if rows[-1]["analyticalPass"] else "Increase"
            message += f"\n{direction} the thickness from {previous} mm using the allowed grid."
        start = time.monotonic()
        try:
            answer = ask(message)
        except (
            OSError,
            ValueError,
            TypeError,
            KeyError,
            IndexError,
            http.client.HTTPException,
            RecursionError,
        ) as exc:
            rows.append({"providerError": type(exc).__name__})
            break
        elapsed = time.monotonic() - start
        row = evaluate(doc, answer)
        rows.append(dict(row, seconds=round(elapsed, 3)))
        if row["optimal"] or row["minimum"] is None:
            break
        if row["valid"]:
            previous = row["thickness"]
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--document",
        type=Path,
        help="One cantilever design instead of the three fixtures",
    )
    parser.add_argument("--prompt-only", action="store_true")
    parser.add_argument("--endpoint", default="http://127.0.0.1:8080/v1")
    parser.add_argument("--model", action="append")
    parser.add_argument(
        "--table",
        action="store_true",
        help="Provide nominal measurements for at most 50 allowed sizes",
    )
    parser.add_argument(
        "--structured",
        action="store_true",
        help="Request schema-constrained JSON output",
    )
    parser.add_argument("--rounds", type=int, choices=(1, 2, 3), default=2)
    parser.add_argument(
        "--allow-remote",
        action="store_true",
        help="Permit requests to the specified HTTPS provider",
    )
    parser.add_argument("--key-env", help="Read a bearer token from this variable only")
    args = parser.parse_args()
    cases = (
        {"custom": json.loads(args.document.read_text(), object_pairs_hook=unique)}
        if args.document
        else CASES
    )
    for doc in cases.values():
        validate(doc)
        if args.table and len(grid(doc)) > 50:
            parser.error("Table mode supports at most 50 thicknesses")
    if args.prompt_only:
        preview = table_prompt if args.table else prompt
        print(preview(next(iter(cases.values()))))
        return
    if not args.model:
        parser.error("Choose --model or --prompt-only")
    endpoint_parts(args.endpoint, args.allow_remote)
    key = os.environ.get(args.key_env) if args.key_env else None
    if args.key_env and not key:
        parser.error("The selected credential variable is empty")
    data = []
    for model in args.model:

        def ask(message, model=model):
            return complete(
                args.endpoint,
                model,
                message,
                remote=args.allow_remote,
                key=key,
                structured=args.structured,
            )

        for name, doc in cases.items():
            rows = benchmark(doc, ask, args.rounds, table=args.table)
            data.append(
                {
                    "model": model,
                    "case": name,
                    "structured": args.structured,
                    "table": args.table,
                    "attempts": rows,
                }
            )
    print(json.dumps(data, indent=2, allow_nan=False))
    if any("providerError" in row["attempts"][-1] for row in data):
        raise SystemExit(2)


if __name__ == "__main__":
    main()
