# Cantilever model benchmark

This check asks a chat model for one number, then measures its proposal
against the same cantilever grid as the optimizer. It runs without a CAD
installation. It tests numeric sizing and response handling. It cannot
establish general CAD quality, FEM convergence or load-bearing capacity.

## Task

All three beams start at 80 × 24 × 6 mm with a 4–24 mm thickness range.
Young's modulus is 2400 MPa, density 1.24 g/cm³, Poisson ratio 0.33.
Apply a vertical force at the free end. Minimize mass with every field
except thickness fixed. The reference enumerates the grid and checks
both nominal bending stress and Euler–Bernoulli tip deflection.

| Case | Force (N) | Stress limit (MPa) | Deflection limit (mm) | Step (mm) | Nominal optimum (mm) |
| --- | ---: | ---: | ---: | ---: | ---: |
| standard | 147.1 | 20 | 2 | 1 | 14 |
| stress | 48 | 6 | 5 | 1 | 13 |
| fractional | 32 | 20 | 1 | 0.5 | 10.5 |

The default prompt includes the formulas, complete numeric design and a computed
measurement. A second attempt receives fresh measurements and a direction
hint, or a parser diagnostic after a rejected reply. The solver's minimum
is withheld. Each attempt is a separate request. Stop early at the optimum,
when no feasible size exists or after a provider failure.

A valid proposal contains a single numeric field, e.g. `{"thickness":12}`.
One enclosing Markdown JSON fence is permitted. Reject duplicate keys,
extra fields, nonfinite numbers and values outside the grid. A valid reply
can fail both physical constraints. The scoring code recomputes those
constraints independently. A real design must still go through CAD and FEM
checks in [the optimizer](../scripts/cantilever.py).

## Local reproduction

From the checkout root, use Python 3.12. Run the tests and preview the
standard prompt without a model.

    python scripts/model-bench-test.py
    python scripts/model_bench.py --prompt-only

Use a trusted local OpenAI-compatible chat endpoint. For the measured runs,
start one llama.cpp server at a time with the corresponding model file.
Set `MODEL` to the GGUF filename without its extension and `DIR` to the
local weights directory.

    llama-server -m "$DIR/$MODEL.gguf" --host 127.0.0.1 --port 8893 -t 2 -c 2048 -np 1 --alias "$MODEL"

From another terminal with the same model alias, run the formula-based modes in order. Restart the server for the table trial.

    python scripts/model_bench.py --endpoint http://127.0.0.1:8893/v1 --model "$MODEL"
    python scripts/model_bench.py --endpoint http://127.0.0.1:8893/v1 --model "$MODEL" --structured
    python scripts/model_bench.py --endpoint http://127.0.0.1:8893/v1 --model "$MODEL" --structured --table

Use `--document PATH` to replace the fixtures with one validated
`open3d/cantilever@1` document. Repeat `--model` for several models served
at the same endpoint. `--rounds` sets a limit of 1–3 attempts per case.
The JSON output records validity, analytical pass, optimality and elapsed
request seconds. Exit code 2 can indicate a provider failure, reported in
the output as `providerError`. A rejected proposal is a benchmark result.

### Optional commercial comparison

External calls require an explicit HTTPS endpoint and `--allow-remote`.
They transmit the numeric inputs and feedback and may incur costs.
Use a provider supporting chat completions, temperature zero and
`max_tokens`. Read the credential from a named environment variable.

    python scripts/model_bench.py --endpoint "$PROVIDER_BASE" --model "$MODEL" --allow-remote --key-env PROVIDER_KEY

No commercial service was called for these measurements. The web editor
uses its own model router and prompt. These are isolated CLI trials.

## Measurements

Linux x86-64 CPU, llama.cpp build b13895 (af9545a50), 2 threads, context
2048, temperature 0, at most 96 output tokens, one run per case and mode.
Plain requests rely on prompting. Structured requests also ask the server
to enforce a JSON object with one numeric field. Both modes use the same
local validation. This small sample does not rank model families.

Thickness proposals in mm are shown in order, before and after feedback.
A dash indicates rejected output. Counts cover individual requests across
the three cases. Latency is median wall time per HTTP request, including
prompt caching and shared CPU effects. Timing comparisons are approximate.

| Model | Mode | Standard | Stress | Fractional | Valid | Both limits met | Optimal | Median s |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| smollm2-360m-instruct-q8_0 | plain | 6 → – | 6 → – | 6 → – | 3/6 | 0/6 | 0/6 | 4.95 |
| smollm2-360m-instruct-q8_0 | structured | 6 → 6 | 6 → 6 | 6 → 6 | 6/6 | 0/6 | 0/6 | 1.36 |
| qwen2.5-0.5b-instruct-q4_k_m | plain | 4 → 5 | 4 → 5 | 4 → 5 | 6/6 | 0/6 | 0/6 | 1.69 |
| qwen2.5-0.5b-instruct-q4_k_m | structured | 4 → 5 | 4 → 5 | 4 → 5 | 6/6 | 0/6 | 0/6 | 1.46 |
| qwen2.5-1.5b-instruct-q4_k_m | plain | – → 4 | – → 5 | – → 5 | 3/6 | 0/6 | 0/6 | 2.53 |
| qwen2.5-1.5b-instruct-q4_k_m | structured | 4 → 5 | 4 → 5 | 4 → 4.5 | 6/6 | 0/6 | 0/6 | 2.84 |

Across these three small models, 12 of 18 plain replies and all 18
structured replies passed parsing and grid checks. No proposed size met
both nominal criteria. Feedback alone did not recover a feasible design
in the second round. Keep the deterministic search and engineering
checks authoritative, even with schema-constrained output.

### Selection from computed measurements

The optional `--table` mode replaces the formula prompt with a choice among
at most 50 rows, ordered by thickness. Each row gives the candidate
thickness and its precomputed mass, stress and deflection. The prompt shows
the limits. It omits pass flags and the reference solution. Measured values
use six significant digits in the prompt. Scoring uses full precision.
The second round has the same direction or parser feedback as above.
Use `--prompt-only --table` to see the standard case locally.

This measures selection from a table. It also changes the wording and
prompt length, so any improvement cannot be attributed solely to supplying
calculated values. The model still needs independent validation.

| Model | Mode | Standard | Stress | Fractional | Valid | Both limits met | Optimal | Median s |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| smollm2-360m-instruct-q8_0 | structured + table | 4 → 4 | 4 → 4 | 4 → 4 | 6/6 | 0/6 | 0/6 | 3.77 |
| qwen2.5-0.5b-instruct-q4_k_m | structured + table | 4 → 4 | 4 → 4 | 4 → 4 | 6/6 | 0/6 | 0/6 | 3.77 |
| qwen2.5-1.5b-instruct-q4_k_m | structured + table | 24 → 23 | 16 → 15 | 4 → 4.5 | 6/6 | 4/6 | 0/6 | 7.32 |

With the table, 18/18 proposals parsed and 4/18 met both nominal limits,
compared with 0/18 feasible in the structured formula trial. All four
feasible proposals came from Qwen2.5 1.5B on the standard and stress
cases. It reduced the mass on retry in both cases. Counting each
model–case pair once, 2/9 achieved feasibility and 0/9 found the minimum.
The two smaller models repeatedly selected the first row. Keep the
deterministic search authoritative.

### Source files

The local binaries and weights were checked against the publisher's SHA-256
values. Only the test code and measurements are included here.

| File | Publisher and revision | SHA-256 |
| --- | --- | --- |
| llama-b13895-bin-ubuntu-x64.tar.gz | [llama.cpp b13895](https://github.com/ggml-org/llama.cpp/releases/tag/b13895) | `81ceae9d635a396eb11a4e4d57249a70f5a59861aa32b8f43ff191abae753ae3` |
| smollm2-360m-instruct-q8_0.gguf | [HuggingFaceTB/SmolLM2-360M-Instruct-GGUF](https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct-GGUF/tree/593b5a2e04c8f3e4ee880263f93e0bd2901ad47f) | `48ab3034d0dd401fbc721eb1df3217902fee7dab9078992d66431f09b7750201` |
| qwen2.5-0.5b-instruct-q4_k_m.gguf | [Qwen/Qwen2.5-0.5B-Instruct-GGUF](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67) | `74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db` |
| qwen2.5-1.5b-instruct-q4_k_m.gguf | [Qwen/Qwen2.5-1.5B-Instruct-GGUF](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/tree/91cad51170dc346986eccefdc2dd33a9da36ead9) | `6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e` |
