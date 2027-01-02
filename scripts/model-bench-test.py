"""Standard library tests. The HTTP fixture stays on loopback."""

import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest.mock import patch

from model_bench import (
    CASES,
    REFERENCE,
    benchmark,
    complete,
    endpoint_parts,
    evaluate,
    parse_suggestion,
    prompt,
    table_prompt,
)


class ModelBench(unittest.TestCase):
    def test_exact_grid_and_closed_schema(self):
        for text in (
            "{}",
            '{"thickness":6,"force":0}',
            '{"thickness":8,"thickness":14}',
            '{"thickness":false}',
            '{"thickness":null}',
            '{"thickness":"14"}',
            '{"thickness":14.00000000000000001}',
            '{"thickness":NaN}',
            '{"thickness":25}',
            '{"thickness":3}',
            '{"thickness":5.5}',
            '{"thickness":1e9999}',
            '{"thickness":14} explanation',
            "x" * 2048,
            None,
        ):
            with self.subTest(text=text):
                self.assertFalse(evaluate(REFERENCE, text)["valid"])
        self.assertEqual(
            parse_suggestion(CASES["fractional"], '{"thickness":10.5}'), 10.5
        )
        self.assertEqual(
            parse_suggestion(dict(REFERENCE, step=0.1), '{"thickness":4.3}'), 4.3
        )

    def test_markdown(self):
        fenced = '```json\n{"thickness":14}\n```'
        self.assertEqual(parse_suggestion(REFERENCE, fenced), 14)
        for text in [fenced + " notes", fenced + fenced, fenced[:-3]]:
            with self.assertRaises(ValueError):
                parse_suggestion(REFERENCE, text)

    def test_table(self):
        message = table_prompt(REFERENCE)
        self.assertIn("stress <= 20 MPa AND deflection <= 2 mm", message)
        rows = message.splitlines()[4:-1]
        self.assertEqual(len(rows), 21)
        self.assertEqual(
            list(map(float, rows[2].split(","))), [6, 14.2848, 81.7222, 24.214]
        )
        self.assertNotIn("analyticalPass", message)
        self.assertNotIn("optimal", message)
        with self.assertRaises(ValueError):
            table_prompt(dict(REFERENCE, step=0.1))
        messages = []

        def ask(text):
            messages.append(text)
            return '{"thickness":14}'

        result = benchmark(REFERENCE, ask, table=True)
        self.assertEqual(messages, [message])
        self.assertTrue(result[0]["optimal"])

    def test_decisions(self):
        for name, t in zip(CASES, [14, 13, 10.5], strict=True):
            doc = CASES[name]
            exact = evaluate(doc, json.dumps({"thickness": t}))
            self.assertTrue(exact["optimal"] and exact["analyticalPass"])
            light = evaluate(doc, json.dumps({"thickness": t - doc["step"]}))
            self.assertTrue(light["valid"] and not light["analyticalPass"])
            heavy = evaluate(doc, json.dumps({"thickness": t + doc["step"]}))
            self.assertTrue(heavy["analyticalPass"] and not heavy["optimal"])
        impossible = evaluate(dict(REFERENCE, maxThickness=8), '{"thickness":8}')
        self.assertIsNone(impossible["minimum"])
        self.assertFalse(impossible["optimal"])

    def test_feedback_and_rejection(self):
        prompts = []
        outputs = iter(['{"thickness":9}', "untrusted response", '{"thickness":14}'])

        def ask(message):
            prompts.append(message)
            return next(outputs)

        rows = benchmark(REFERENCE, ask, 3)
        self.assertEqual(len(rows), 3)
        self.assertTrue(rows[-1]["optimal"])
        self.assertIn("Increase the thickness from 9.0", prompts[1])
        self.assertIn("rejected", prompts[2])
        self.assertNotIn("untrusted response", prompts[2])
        with self.assertRaises(ValueError):
            prompt(dict(REFERENCE, extra="discard"))

    def test_transport(self):
        for url, remote in [
            ("http://remote.invalid/v1", True),
            ("https://remote.invalid/v1", False),
            ("https://localhost@remote.invalid/v1", True),
            ("http://127.0.0.1/v1?secret=test", False),
        ]:
            with self.assertRaises(ValueError):
                endpoint_parts(url, remote)
        endpoint_parts("https://remote.invalid/v1", True)
        with patch("model_bench.complete", side_effect=TimeoutError("secret")) as ask:
            result = benchmark(REFERENCE, ask)
            self.assertEqual(result, [{"providerError": "TimeoutError"}])

    def test_schema_request_and_redirect(self):
        captures = []

        class Local(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                captures.append((self.path, body))
                if len(captures) == 2:
                    self.send_response(307)
                    self.send_header("Location", "/do-not-follow")
                    self.end_headers()
                else:
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(
                        json.dumps(
                            {"choices": [{"message": {"content": '{"thickness":14}'}}]}
                        ).encode()
                    )

        with HTTPServer(("127.0.0.1", 0), Local) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                base = f"http://127.0.0.1:{server.server_port}/v1"
                answer = complete(base, "local", prompt(REFERENCE), structured=True)
                self.assertTrue(evaluate(REFERENCE, answer)["optimal"])
                self.assertEqual(captures[0][0], "/v1/chat/completions")
                self.assertTrue(
                    captures[0][1]["response_format"]["json_schema"]["strict"]
                )
                with self.assertRaises(ValueError):
                    complete(base, "local", "second")
                self.assertEqual(len(captures), 2)
            finally:
                server.shutdown()
                worker.join()


if __name__ == "__main__":
    unittest.main()
