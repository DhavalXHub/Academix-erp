# Automatic flags: after-batching evaluation questions (44)

Generated 2026-12-17 by the checks now built into Academix and GenQuiz (evidence check against the PDF text, malformed-question check, duplicate check). **These are not correctness labels.** No question is marked correct or incorrect; the answer keys still need your judgment in `MANUAL_REVIEW_after-batching.md` (left unchanged).

## Summary

- Evidence quotes: 40 exact in the PDF, 3 close (extraction noise), 1 not in the PDF.
- Page references: 0 wrong; 1 missing or invalid.
- Malformed (term compared with itself / placeholder wording): 1.
- Duplicates within one quiz: none caught by the earlier version; **update (2026-12-17 finalization):** manual PDF review found **Q42/Q44 (run 6, CCM_Unit3.pdf p. 14)** are a genuine within-quiz duplicate (exact same evidence sentence, slightly reworded question and key). `questionMapper.isDuplicatePair` now catches this pair and also catches Q4/Q8, Q5/Q7, Q17/Q22, Q18/Q25 across runs while leaving Q6/Q9, Q37/Q41, Q37/Q43, Q41/Q43 and Q33/Q34 distinct.
- Questions with at least one definite flag: 2 of 44. The rest need only the normal answer-key check.

Note: the earlier sheet listed Q6/Q9 and Q37/Q41/Q43 as near-duplicates. They are different terms asked with the same stock wording, and the improved check does not flag them.

## Flagged questions

| Q | Run | PDF | Flags |
|---|---|---|---|
| Q2 | 1 | CCM_Unit1.pdf | Heuristic: answer key has low word overlap with the evidence (often a false alarm). |
| Q6 | 2 | CCM_Unit1.pdf | Unsupported citation: the evidence quote is not in the PDF. |
| Q17 | 3 | CCM_Unit2.pdf | Heuristic: answer key has low word overlap with the evidence (often a false alarm). |
| Q29 | 4 | CCM_Unit2.pdf | Malformed: The question compares a term with itself. Malformed: The question or an option contains placeholder wording (e.g. "the other term"). No valid page reference (stored: 0); quote found on p. 20. |

## What needs your judgment

1. Every answer key (all 44): the checks confirm the quote exists in the PDF, not that the keyed option is the right answer.
2. Q6: is the question still answerable from the real PDF sentence ("domain name … profiting")? Its quote is not in the PDF.
3. Q29: the question is defective as written (compares Bluesnarfing with itself); decide whether to count it as incorrect.
4. Heuristic low-overlap flags: usually false alarms; confirm the key against the quote.
