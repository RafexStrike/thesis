# LongTutor Benchmarking — Experiment Closeout Report

**Project:** Brain-inspired Learner Memory Prototype  
**Benchmark:** LongTutor, XES3G5M  
**Status:** Initial benchmarking phase closed; results are exploratory  
**Date:** 19 December 2026

## 1. Executive summary

We prepared the LongTutor XES3G5M data, reproduced benchmark history features, generated tutoring predictions, and evaluated a 30-sample Gemini 3.1 Flash-Lite run against human annotations.

The most consistent weakness was **multi-session reasoning**. Diagnosis performance was limited and concentrated in the *Procedural Error* class. Memory scores varied depending on which LLM judged the same predictions.

**Important interpretation:** these experiments do not establish that our proposed learner-memory architecture failed. The reported predictions were generated using LongTutor's `eval_ai_tutor.py` baseline, which supplies long interaction history and benchmark memory questions. The benchmark-specific episode conversion and retrieval prototype were prepared separately, but their retrieved results were not integrated into the evaluated inference path. The production episodic–semantic memory, belief-update, association, and consolidation pipeline was therefore not evaluated end-to-end.

The evidence supports this conclusion:

> The tested LongTutor baseline had weaknesses in multi-session reasoning and learner diagnosis. The proposed learner-memory architecture remains unvalidated by this experiment; it has not been experimentally disproven.

It is reasonable to pause this benchmark phase and reconsider the architecture before investing in larger runs.

## 2. Research direction

**Learning What to Remember: Outcome-Grounded Episodic–Semantic Memory for LLM Tutoring.**

The intended system transforms learner interactions into calibrated, evidence-grounded, revisable learner-state estimates; selectively preserves pedagogically useful episodes; and uses that state to improve future instruction.

The proposed components are:

- **Episodic memory:** learner questions, answers, reasoning, feedback, and outcomes when available.
- **Semantic learner memory:** concept-level mastery estimates and provisional misconception beliefs linked to evidence.
- **Associative memory:** links episodes, concepts, prerequisites, and interventions.
- **Query-time controller:** retrieves relevant learner evidence and subject knowledge.
- **Memory-value controller:** estimates evidence confidence, pedagogical value, and query relevance separately.
- **Consolidation:** replays episodes, updates semantic beliefs, handles contradictions, and revises memory value.
- **Delayed outcome feedback:** intended to test whether memory supports later retention and transfer.

This is not a claim that the system simulates the human brain.

## 3. Data preparation

### Environment

Repository location:

`benchmarks/LongTutor`

Python 3.14.10 and a local virtual environment were used. Packages were installed as needed, including Jieba, NumPy, tqdm, the OpenAI SDK, and rouge-score.

Gemini was accessed through its OpenAI-compatible endpoint:

`https://generativelanguage.googleapis.com/v1beta/openai/`

The API key was loaded from the project-root `.env` into the Fish terminal environment. The key is intentionally not recorded here.

### Dataset inspection

| Dataset item | Count |
|---|---:|
| Students in `sequences_long.jsonl` | 3,437 |
| Interactions per student | 200 |
| Total interactions | 687,400 |
| Correct responses | 541,594 |
| Incorrect responses | 145,806 |
| Question-bank entries | 7,652 |
| Gold-annotated samples | 1,000 |
| Memory queries per gold sample | 3 |

All interaction question IDs checked against the question bank were valid.

### Episode conversion

Created:

`scripts/build_memory_episodes.py`

Output:

`data/XES3G5M/memory_episodes.jsonl`

It converted 687,400 XES3G5M interactions into benchmark-specific episode records containing student ID, sequence index, question ID, timestamp, correctness, question content, concept paths/levels, searchable text/tokens, and source information.

This benchmark adapter is not the same as the production application's `LearningEpisode` schema. It does not invent unavailable reasoning, confidence, or feedback.

### Retrieval prototype

Created:

`scripts/retrieve_memory_episodes.py`

It groups episodes by student and sequence order and supports BM25 retrieval using Jieba-token and character-bigram representations. Retrieval is restricted to earlier interactions.

A leakage correction was made: the current interaction's correctness/outcome was removed from the retrieval query. The query uses current question content and concept paths only.

This retrieval prototype was inspected diagnostically, but it was **not integrated into the LongTutor inference/evaluation path used for the reported model scores**.

### History feature reproduction and gold alignment

Created:

`scripts/prepare_xes3g5m.py`

Output:

`data/XES3G5M/history_features_lastq.jsonl`

The script reproduces LongTutor-style features: prior history, concept-overlapping related history, recent and overall accuracy, related-concept accuracy/count, last correct interaction information, and current-question error-rate feature.

It reproduced the sample key using UID and SHA-256 of `question_info`.

Result:

```text
Generated samples: 3437
Gold keys matched: 1000
Gold keys unmatched: 0
```

**Leakage caution:** the computed current-question error-rate feature uses information across the student's sequence and may include future/current information. The standard evaluation used `use_feature=False`, so this feature was not injected through that option. Do not use it as evidence in a causal comparison without revisiting its construction.

## 4. Inference and evaluation method

The inference script was:

`scripts/eval_ai_tutor.py`

It builds a tutoring prompt from the current question, historical interactions, related history, and three memory queries. It asks the model for memory answers, a learner diagnosis, reasoning, strategy, and teaching content.

The standard run used the script's default long-history setting and `use_feature=False`.

The metrics script was:

`scripts/compute_ai_tutor_eval_metrics.py`

It compares predictions with:

`data/XES3G5M/human_an_updated.jsonl`

Reported metric groups:

- Memory-query correctness, overall and by query type.
- Diagnosis accuracy and per-label precision, recall, and F1.
- LLM-judged teaching-content scores.
- ROUGE-L text similarity.

These metrics do not measure delayed retention, independent learning, or actual improvement in a learner's knowledge over time.

## 5. Three-sample pilot — Gemini 3.8 Flash

Generator settings: `gemini-3.8-flash`, temperature 0, max output tokens 3,000, one worker.

Prediction file:

`data/XES3G5M/gemini-3.8-flash-pilot.jsonl`

Generation completed with three successful predictions and no missing gold matches. Manual inspection found all nine memory answers semantically correct, although exact string comparison was stricter because some answers included additional explanation or units. One of three diagnoses matched the human annotation exactly.

Metrics file:

`data/XES3G5M/gemini-3.1-flash-lite-pilot-metrics.jsonl`

The judge was Gemini 3.1 Flash-Lite.

| Metric | Result |
|---|---:|
| Memory correctness | 9/9 (100%) |
| Information Extraction | 3/3 (100%) |
| Multi-session Reasoning | 3/3 (100%) |
| Hallucination Check | 3/3 (100%) |
| Diagnosis accuracy | 1/3 (33.3%) |
| Diagnosis macro-F1 | 0.25 |
| Teaching overall score | 3.3/5 |
| ROUGE-L | 0.354 |

This pilot is far too small for general conclusions.

## 6. Gemini 3.8 Flash 30-sample attempt

A 30-sample generation run used `gemini-3.8-flash`, temperature 0, max output tokens 3,000, one worker.

It encountered HTTP 429 rate-limit errors. At the point inspected:

| Status | Count |
|---|---:|
| Successful predictions | 14 |
| Failed records | 10 |
| Samples not reached | 6 |
| Total saved records | 24 |

Files:

- Original partial output: `data/XES3G5M/gemini-3.8-flash-baseline-30.jsonl`
- Clean file preserving the 14 successful records: `data/XES3G5M/gemini-3.8-flash-baseline-30-retry.jsonl`

**Status:** this 30-sample Gemini 3.8 Flash baseline was not completed or evaluated in the work recorded here. Do not report it as a completed 30-sample run.

## 7. Completed 30-sample generation — Gemini 3.1 Flash-Lite

Settings: `gemini-3.1-flash-lite`, temperature 0, max output tokens 3,000, one worker.

Prediction file:

`data/XES3G5M/gemini-3.1-flash-lite-baseline-30-retry.jsonl`

Generation completed in approximately 20 minutes.

Verification:

```text
Total records: 30
Unique samples: 30
Failed records: 0
Missing keys: 0
```

This is the completed 30-sample prediction set used in both evaluations below.

## 8. Evaluation A — Gemini 3.1 Flash-Lite judge

Metrics file:

`data/XES3G5M/gemini-3.1-flash-lite-baseline-30-metrics.jsonl`

The evaluator processed 30 new samples with no missing gold annotations.

### Memory-query results

| Query type | Correct | Total | Accuracy |
|---|---:|---:|---:|
| Information Extraction | 21 | 30 | 70.0% |
| Multi-session Reasoning | 6 | 30 | 20.0% |
| Hallucination Check | 25 | 30 | 83.3% |
| **Overall** | **52** | **90** | **57.8%** |

### Diagnosis results

| Metric | Result |
|---|---:|
| Correct diagnoses | 17/30 |
| Accuracy | 56.7% |
| Macro-F1 | 0.30 |

| Diagnosis | Precision | Recall | F1 | TP | Predicted | Gold |
|---|---:|---:|---:|---:|---:|---:|
| Recall Failure | 0.000 | 0.000 | 0.000 | 0 | 0 | 8 |
| Transfer Deficit | 0.000 | 0.000 | 0.000 | 0 | 0 | 1 |
| Procedural Error | 0.609 | 0.933 | 0.737 | 14 | 23 | 15 |
| Conceptual Gap | 0.429 | 0.500 | 0.462 | 3 | 7 | 6 |

The model predicted Procedural Error 23 times, while the gold subset contained 15 such labels. It did not predict Recall Failure or Transfer Deficit in this subset.

### Teaching-content results

Only 16 of the 30 samples were scored.

| Measure | Average |
|---|---:|
| History score | 1.3 |
| Strategy score | 3.5 |
| Coherence score | 4.4 |
| Comprehension score | 4.3 |
| Overall score | 3.4 |
| ROUGE-L | 0.398 |

## 9. Evaluation B — Gemini 3.8 Flash judge

Metrics file:

`data/XES3G5M/gemini-3.1-flash-lite-baseline-30-metrics-judge-3.8.jsonl`

This was a fresh evaluation of the same 30 predictions. The evaluator processed 30 new samples with no missing gold annotations.

### Memory-query results

| Query type | Correct | Total | Accuracy |
|---|---:|---:|---:|
| Information Extraction | 13 | 30 | 43.3% |
| Multi-session Reasoning | 4 | 30 | 13.3% |
| Hallucination Check | 23 | 30 | 76.7% |
| **Overall** | **40** | **90** | **44.4%** |

### Diagnosis results

| Metric | Result |
|---|---:|
| Correct diagnoses | 17/30 |
| Accuracy | 56.7% |
| Macro-F1 | 0.30 |

Per-label results were identical to Evaluation A:

| Diagnosis | Precision | Recall | F1 | TP | Predicted | Gold |
|---|---:|---:|---:|---:|---:|---:|
| Recall Failure | 0.000 | 0.000 | 0.000 | 0 | 0 | 8 |
| Transfer Deficit | 0.000 | 0.000 | 0.000 | 0 | 0 | 1 |
| Procedural Error | 0.609 | 0.933 | 0.737 | 14 | 23 | 15 |
| Conceptual Gap | 0.429 | 0.500 | 0.462 | 3 | 7 | 6 |

### Teaching-content results

Only 7 of the 30 samples were scored.

| Measure | Average |
|---|---:|
| History score | 1.1 |
| Strategy score | 2.1 |
| Coherence score | 4.1 |
| Comprehension score | 4.0 |
| Overall score | 3.0 |
| ROUGE-L | 0.398 |

## 10. Comparing the two judges

Both judges evaluated the exact same Gemini 3.1 Flash-Lite predictions.

| Metric | Flash-Lite judge | Flash judge |
|---|---:|---:|
| Overall memory accuracy | 57.8% | 44.4% |
| Information Extraction | 70.0% | 43.3% |
| Multi-session Reasoning | 20.0% | 13.3% |
| Hallucination Check | 83.3% | 76.7% |
| Diagnosis accuracy | 56.7% | 56.7% |
| Diagnosis macro-F1 | 0.30 | 0.30 |
| Teaching overall score | 3.4/5 | 3.0/5 |
| Teaching responses scored | 16 | 7 |
| ROUGE-L | 0.398 | 0.398 |

Interpretation:

1. **Multi-session reasoning was weak under both judges:** 20.0% and 13.3%. This is the clearest repeated weakness.
2. **Hallucination checking was the strongest memory-query category:** 83.3% and 76.7%.
3. **Overall memory accuracy was judge-sensitive:** the scores differed by 13.4 percentage points.
4. **Diagnosis results were identical:** 56.7% accuracy and 0.30 macro-F1. Predictions were heavily concentrated in Procedural Error.
5. **Teaching scores are not a clean comparison:** the judges scored different numbers of responses (16 versus 7).
6. **ROUGE-L was identical:** 0.398. This is text overlap, not a measure of teaching effectiveness.

The judges were different Gemini models but share a provider/model family. This is not fully independent evaluation. Human review or a separately validated evaluation protocol would strengthen future results.

## 11. What the experiments establish — and what they do not

### Supported by the experiments

- Data preparation and gold-key alignment worked for all 1,000 gold samples.
- A 30-sample Gemini 3.1 Flash-Lite prediction set was generated successfully, with 30 unique samples and no failed records.
- The tested baseline struggled with multi-session reasoning on this subset.
- Diagnosis performance was limited and class-imbalanced.
- Memory-query scores varied by LLM judge.
- Teaching-content scoring was incomplete.

### Not established

- That the proposed learner-memory architecture improves or worsens tutoring.
- That episodic–semantic memory is better or worse than full-history prompting.
- That production retrieval, belief updating, association, or consolidation caused the observed results.
- That any approach improves delayed retention, transfer, or independent learning.
- That the 30-sample results generalize to all 1,000 annotated cases or the full dataset.
- That Gemini 3.1 Flash-Lite is better or worse than Gemini 3.8 Flash. A completed matched 30-sample Gemini 3.8 generator run is not available here.

### Why this is not an architecture-level failure result

The evaluated inference path was LongTutor's `eval_ai_tutor.py`, which supplies long interaction history and benchmark memory questions. The benchmark episode conversion and retrieval prototype were prepared separately, but the reported predictions were not generated by the production learner-memory architecture.

The experiment therefore tests a LongTutor baseline prompting setup, not our architecture as a treatment condition. It cannot isolate the architecture's effect. The accurate status is **architecture not yet validated**, not **architecture experimentally disproven**.

## 12. Files produced

Paths are relative to `benchmarks/LongTutor`.

### Preparation and retrieval

| File | Purpose |
|---|---|
| `scripts/build_memory_episodes.py` | Converts XES3G5M interactions into episode records |
| `scripts/retrieve_memory_episodes.py` | BM25 retrieval prototype over prior episodes |
| `scripts/prepare_xes3g5m.py` | Reproduces history features and aligns samples with gold keys |
| `data/XES3G5M/memory_episodes.jsonl` | 687,400 benchmark episode records |
| `data/XES3G5M/history_features_lastq.jsonl` | Prepared history features for 3,437 students |

### Predictions and metrics

| File | Status |
|---|---|
| `data/XES3G5M/gemini-3.8-flash-pilot.jsonl` | Completed 3-sample pilot |
| `data/XES3G5M/gemini-3.1-flash-lite-pilot-metrics.jsonl` | Pilot metrics |
| `data/XES3G5M/gemini-3.8-flash-baseline-30.jsonl` | Partial: 14 success, 10 failed, 6 not reached |
| `data/XES3G5M/gemini-3.8-flash-baseline-30-retry.jsonl` | Preserves 14 successful predictions; incomplete |
| `data/XES3G5M/gemini-3.1-flash-lite-baseline-30-retry.jsonl` | Completed 30-sample prediction set |
| `data/XES3G5M/gemini-3.1-flash-lite-baseline-30-metrics.jsonl` | Metrics judged by Gemini 3.1 Flash-Lite |
| `data/XES3G5M/gemini-3.1-flash-lite-baseline-30-metrics-judge-3.8.jsonl` | Metrics judged by Gemini 3.8 Flash |

### Local backup

A local backup was created under:

`benchmarks/LongTutor/backups/`

It contains a copy of `data/XES3G5M/` and the three preparation/retrieval scripts. This is a same-machine backup, not an off-device or cloud backup.

## 13. Checkpoint if the research resumes

Do not immediately scale the same baseline to hundreds of samples. First define the architecture-level hypothesis and ensure the evaluated inference path actually uses the proposed memory system.

A future controlled comparison should distinguish:

1. **Full-history baseline:** LongTutor-style history supplied directly to the model.
2. **Retrieval-only memory:** selected prior episodes supplied to the model.
3. **Proposed learner memory:** retrieved episodes plus consolidated semantic learner state and evidence/confidence information.

Keep generator model, evaluation set, prompt budget, and evaluation protocol controlled across conditions. Report per-query-type and per-diagnosis-class results, not only aggregate accuracy. Inspect judge disagreements and manually review a sample of judgments.

If the research claim concerns durable learning, add delayed retention and transfer outcomes. LongTutor's current memory-query and teaching metrics alone cannot establish that claim.

Before implementing another architecture, inspect failure cases—especially multi-session reasoning and missed Recall Failure diagnoses—to determine whether the bottleneck is retrieval, evidence aggregation, learner-state inference, diagnosis taxonomy, prompt construction, or evaluation design.

## 14. Final status

| Work item | Status |
|---|---|
| Benchmark data preparation | Completed |
| Gold-key alignment | Completed: 1,000/1,000 |
| Episode conversion | Completed |
| Retrieval prototype | Implemented; not integrated into evaluated inference |
| Three-sample pilot | Completed |
| Gemini 3.1 Flash-Lite 30-sample generation | Completed and verified |
| Two 30-sample evaluations | Completed |
| Gemini 3.8 Flash 30-sample generation | Incomplete due to rate limiting |
| Production learner-memory architecture evaluated end-to-end on LongTutor | No |
| Delayed learning improvement measured | No |

This report is the checkpoint for the next research phase. Preserve the listed files and use this report as context if the project is resumed.
