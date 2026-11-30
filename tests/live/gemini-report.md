# Gemini Live Refine Report (L3)

- **Model:** `gemini-3.5-flash-lite`
- **L1 /v1/health:** SKIP (API server not reachable at http://127.0.0.1:8787 (fetch failed))
- **Utterances Evaluated:** 30
- **Fact Recall:** 87% (target >= 98%)
- **Hallucinated Facts (NUM_INVENTED/DRUG_INVENTED):** 0 (target 0)
- **Length Compliance (<= 300 graphemes):** 100%
- **Fidelity Check Pass Rate:** 100%
- **LLM Pass / Rules Fallback:** 18/30 llm (40% fallback, target < 10%)
- **Latency (avg / p50 / p95):** 920 ms / 969 ms / 1382 ms
- **Total Tokens (in / out):** 6474 / 2386
- **Budget Usage (`gemini_calls`):** 30 / 100

| ID | Lang | Source | Clean Graphemes | Checks Pass | Latency | Tokens (in/out) | Note |
| --- | --- | --- | --- | --- | --- | --- | --- |
| eval-mr-01 | mr | llm | 39 | true | 1904 ms | 352/128 | ok |
| eval-mr-02 | mr | llm | 34 | true | 1072 ms | 355/142 | ok |
| eval-mr-03 | mr | llm | 28 | true | 1019 ms | 350/120 | ok |
| eval-mr-04 | mr | llm | 34 | true | 1036 ms | 353/134 | ok |
| eval-mr-05 | mr | llm | 34 | true | 825 ms | 359/99 | ok |
| eval-mr-06 | mr | llm | 36 | true | 1201 ms | 353/126 | ok |
| eval-mr-07 | mr | llm | 47 | true | 992 ms | 359/135 | ok |
| eval-mr-08 | mr | llm | 36 | true | 1050 ms | 351/125 | ok |
| eval-mr-09 | mr | llm | 46 | true | 924 ms | 362/134 | ok |
| eval-mr-10 | mr | llm | 73 | true | 1247 ms | 476/304 | ok |
| eval-hi-01 | hi | llm | 30 | true | 969 ms | 350/130 | ok |
| eval-hi-02 | hi | llm | 33 | true | 1130 ms | 351/119 | ok |
| eval-hi-03 | hi | llm | 23 | true | 1039 ms | 349/118 | ok |
| eval-hi-04 | hi | llm | 34 | true | 969 ms | 351/84 | ok |
| eval-hi-05 | hi | llm | 39 | true | 1088 ms | 352/142 | ok |
| eval-hi-06 | hi | llm | 29 | true | 831 ms | 351/112 | ok |
| eval-en-01 | en | llm | 56 | true | 1022 ms | 350/116 | ok |
| eval-en-02 | en | rules | 65 | true | 982 ms | 0/0 | REFINE_BLOCKED:http_429 |
| eval-en-03 | en | llm | 68 | true | 1382 ms | 350/118 | ok |
| eval-en-04 | en | rules | 71 | true | 508 ms | 0/0 | REFINE_BLOCKED:http_429 |
| eval-mix-01 | mixed | rules | 53 | true | 652 ms | 0/0 | REFINE_BLOCKED:http_429 |
| eval-mix-02 | mixed | rules | 44 | true | 640 ms | 0/0 | REFINE_BLOCKED:http_429 |
| eval-mix-03 | mixed | rules | 42 | true | 618 ms | 0/0 | REFINE_BLOCKED:http_429 |
| eval-mix-04 | mixed | rules | 48 | true | 649 ms | 0/0 | REFINE_BLOCKED:http_429 |
| eval-mix-05 | mixed | rules | 46 | true | 552 ms | 0/0 | REFINE_BLOCKED:http_429 |
| eval-mix-06 | mixed | rules | 33 | true | 688 ms | 0/0 | REFINE_BLOCKED:http_429 |
| eval-mix-07 | mixed | rules | 91 | true | 707 ms | 0/0 | REFINE_BLOCKED:http_429 |
| eval-mix-08 | mixed | rules | 32 | true | 666 ms | 0/0 | REFINE_BLOCKED:http_429 |
| eval-mix-09 | mixed | rules | 39 | true | 570 ms | 0/0 | REFINE_BLOCKED:http_429 |
| eval-mix-10 | mixed | rules | 202 | true | 674 ms | 0/0 | REFINE_BLOCKED:http_429 |

## Fallback / Blocked Events
- `eval-en-02`: REFINE_BLOCKED (http_429)
- `eval-en-04`: REFINE_BLOCKED (http_429)
- `eval-mix-01`: REFINE_BLOCKED (http_429)
- `eval-mix-02`: REFINE_BLOCKED (http_429)
- `eval-mix-03`: REFINE_BLOCKED (http_429)
- `eval-mix-04`: REFINE_BLOCKED (http_429)
- `eval-mix-05`: REFINE_BLOCKED (http_429)
- `eval-mix-06`: REFINE_BLOCKED (http_429)
- `eval-mix-07`: REFINE_BLOCKED (http_429)
- `eval-mix-08`: REFINE_BLOCKED (http_429)
- `eval-mix-09`: REFINE_BLOCKED (http_429)
- `eval-mix-10`: REFINE_BLOCKED (http_429)
