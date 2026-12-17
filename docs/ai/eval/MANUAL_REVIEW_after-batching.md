# Manual review: "after-batching" eval questions (Groq, CCM Units 1–3)

Prepared 2026-12-17 for the owner's manual check. **Nothing here is a correctness verdict**: the automatic checks below only help you decide where to look first.

- 44 questions: the 34 in `after-batching_questions.md` (runs 1–5) **plus 10 from run 6** (CCM_Unit3, 10 requested). Run 6 finished in the database, but the eval lost track of it when its login token expired, so it was missing from the original file.
- Runs 7–8 (CCM_Unit4) never started (token expired before they were created), so there are no Unit 4 questions.
- "Evidence" is the quote GenQuiz attached. "Found on cited page" means the quote text really is on that PDF page (checked with PyMuPDF). It does **not** prove the key is right.
- Automatically flagged for a closer look: **8 of 44**. The flagged list is first, then all questions in order.

How to mark: put `x` in one box per question; add a note for anything wrong or unclear.

| Summary | Count |
|---|---|
| Evidence quote found on the cited page (exact or ≥80% of words) | 42 / 44 |
| Heuristic "evidence supports key" = no | 2 (run 6 not judged by the heuristic) |
| Negative (NOT/EXCEPT) questions | 1 |
| Near-duplicate pairs inside the same quiz | 3 |
| Similar pairs across different runs (same PDF asked twice; expected) | 12 |

## Verified PDF Audit (2026-12-17)

All 44 questions were checked directly against the original source PDFs (`D:\Sem 7\CCM\CCM_Unit1.pdf`, `CCM_Unit2.pdf`, `CCM_Unit3.pdf`) using PyMuPDF text extraction, inspecting the question stem, answer key, distractors, page number, and quoted evidence. **The original question blocks and `[ ]` human sign-off checkboxes below are preserved untouched**; objective findings are recorded here and in each flagged question's `Notes:` line so verified errors and items needing owner judgment stay strictly separated.

### Objective audit summary

| Category | Count | Questions | Finding |
|---|---:|---|---|
| **Defective / malformed (❌)** | 1 | **Q29** | Self-comparison (`'Bluesnarfing' differ from 'Bluesnarfing'`), placeholder `"the other term"`, stored page `0` (real page: `CCM_Unit2.pdf` p. 20), and corrupted evidence quote splicing Car Whisperer's phrasing (`"It is a piece of software that"`). Cannot be fixed by minor edit; discard/regenerate. |
| **Misquoted source + typos in key (⚠️)** | 1 | **Q6** | Intended concept is correct (distractors A/C/D are clearly wrong), but PDF `CCM_Unit1.pdf` p. 5 says `"registering, selling or using a domain name with the intent of profiting from the goodwill of someone else’s trademark."` Q6 says `"business name"` and `"profuring"`, and its quoted evidence is not in the PDF. **Objective correction:** replace wording with `"domain name"` / `"profiting"` and exact p. 5 quote (do not alter historical eval JSON). |
| **Within-quiz duplicate (previously missed)** | 1 pair (2 Qs) | **Q42 / Q44** (run 6) | Both test the exact same sentence (`CCM_Unit3.pdf` p. 14: `"Unlike viruses or worms, Trojans do not replicate themselves but they can be equally destructive."`). Previously missed by both `AUTO_FLAGS_after-batching.md` and `questionMapper.isDuplicatePair` because the two keys end differently (`"whereas viruses and worms do"` vs `"but can be equally destructive"`). `isDuplicatePair` has now been fixed to catch this pair. |
| **Verified correct with minor caveat (⚠️)** | 11 | **Q2, Q10, Q15, Q17, Q19, Q22, Q24, Q27, Q33, Q39, Q40** | All 11 have a **valid answer key supported by the cited PDF page**. Minor notes: **Q2** (NOT question; PDF has typo `"set of the virus"`), **Q10** (evidence quotes Trojan on p. 17; virus definition is on p. 16), **Q15** (evidence omits the cybercrime definition right above it on p. 3), **Q17** (adds `"Directly"`, inferred from p. 7), **Q19 & Q24** (evidence truncated at 400 chars: `"Multi-Dimensiona"`; PDF p. 22 has full name), **Q22** (mixed option grammar, unambiguously C), **Q27** (faithful to PDF p. 12, which has an inline diagram caption spliced inside the sentence; textbook claim itself is oversimplified vs real LDAP/TCP history), **Q33 & Q40** (PDF p. 29 literally has typo `"which 0is"`), **Q39** (PDF p. 10 has `"obscurethe"`, causing 0.81 trigram match). |
| **Verified clean against source PDF (✅)** | 31 | All remaining Qs (incl. Q42 and Q44 content-wise; note Q44 duplicates Q42 inside run 6) | Answer key, distractors, cited page, and evidence quote all match the source PDF accurately. Note: Q6/Q9, Q37/Q41, Q37/Q43, Q41/Q43, Q33/Q34 are **not** duplicates (false positives from the older review-sheet heuristic). |

### Across-run duplicate pairs (same PDF asked in two runs, expected)

12 pairs (11 same-PDF + 1 cross-unit): Q1/Q6 (Unit 1 p. 5), Q4/Q8 (Unit 1 p. 16), Q5/Q7 (Unit 1 p. 17), Q12/Q26 (Unit 1 p. 12 vs Unit 2 p. 18 — Smishing), Q16/Q21 (Unit 2 p. 5), Q17/Q22 (Unit 2 p. 7), Q18/Q25 (Unit 2 p. 21), Q19/Q24 (Unit 2 p. 22), Q30/Q35 (Unit 3 p. 8), Q31/Q36 (Unit 3 p. 20), Q33/Q40 (Unit 3 p. 29), Q34/Q37 (Unit 3 p. 30).

### Items requiring owner judgment

1. **Eval scoring policy:** decide whether **Q6** counts as partial/incorrect or corrected, whether **Q29** counts as incorrect (recommended ❌), and whether **Q44** (duplicate of Q42 inside run 6) lowers run 6's unique-question delivery from 10/10 to 9/10.
2. **Q27 curriculum accuracy:** the key strictly matches the course PDF (`CCM_Unit2.pdf` p. 12), which attributes LDAP being "lightweight" to lacking security features in its initial version. Decide whether to keep it as exam-faithful to the syllabus notes or clarify in class that LDAP is also lightweight because it runs over TCP/IP instead of the full OSI stack.
3. **Final sign-off:** confirm the `[ ]` checkboxes below after reviewing these findings.

## Pre-review observations (checked against the PDFs by Claude; please confirm)

- **Q29 is defective.** It asks how "Bluesnarfing" differs from "Bluesnarfing", cites page 0 (no such page), and its key refers to "the other term". CCM_Unit2 p. 20 contrasts Bluesnarfing with Bluebugging/Bluejacking, so the second term was lost during generation, and GenQuiz's validator did not catch it. Suggested mark: ❌.
- **Q6 misquotes the source.** CCM_Unit1 p. 5 says "registering, selling or using a **domain** name with the intent of **profiting** …". Q6's key and evidence say "**business** name … **profuring**". The intended answer is the right one, but the wording is wrong and the quoted evidence is not in the PDF. Suggested mark: ⚠️ (fix the wording before use).
- **Possible duplicates inside one quiz:** Q6/Q9 (run 2) and Q37/Q41/Q43 (run 6) ask about the same idea. Keep one of each group if they read as the same question.
- Q2 and Q17 were marked "evidence does not clearly support the key" by the lexical heuristic. Q2 is a NOT question, where that heuristic is unreliable; check both by hand.
- Everything else: the evidence quote is on the cited page. That makes the source easy to check, but you still need to judge whether the key is right.

## Flagged first

| Q | PDF, page | Why flagged |
|---|---|---|
| Q2 | CCM_Unit1.pdf, p. 16 | heuristic: evidence does not clearly support the key; negative question (NOT/EXCEPT): check the key carefully |
| Q6 | CCM_Unit1.pdf, p. 5 | evidence not verified on cited page; similar to Q1 — different run, expected overlap; similar to Q9 — SAME QUIZ (possible duplicate); similar to Q26 — different run, expected overlap |
| Q9 | CCM_Unit1.pdf, p. 18 | similar to Q1 — different run, expected overlap; similar to Q6 — SAME QUIZ (possible duplicate) |
| Q17 | CCM_Unit2.pdf, p. 7 | heuristic: evidence does not clearly support the key; similar to Q22 — different run, expected overlap |
| Q29 | CCM_Unit2.pdf, p. 0 | evidence not verified on cited page |
| Q37 | CCM_Unit3.pdf, p. 30 | similar to Q34 — different run, expected overlap; similar to Q41 — SAME QUIZ (possible duplicate); similar to Q43 — SAME QUIZ (possible duplicate) |
| Q41 | CCM_Unit3.pdf, p. 30 | similar to Q34 — different run, expected overlap; similar to Q37 — SAME QUIZ (possible duplicate) |
| Q43 | CCM_Unit3.pdf, p. 20 | similar to Q34 — different run, expected overlap; similar to Q37 — SAME QUIZ (possible duplicate) |

## All questions

### Q1. According to the provided text, what is the primary definition of cybersquatting?

- **A. Registering, selling, or using a domain name with the intent of profiting from the goodwill of someone else’s trademark ← key**
- B. Forcefully taking control of a website by cracking the password and changing it
- C. Sending a large number of emails to a victim to crash their email account
- D. Using information and communications technology to harass another individual or organization

_Source: CCM_Unit1.pdf, p. 5 · General Overview · run 1 (asked 5)_  
_Evidence: “Cybersquatting means registering, selling or using a domain name with the intent of profiting from the goodwill of someone else’s trademark.” — **found on cited page**_  
_⚑ similar to Q6 — different run, expected overlap; similar to Q9 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q2. Which of the following is NOT listed in the text as a typical action a computer virus can take?

- A. Scramble data on a hard disk
- B. Delete files inside the system
- **C. Encrypt the user's entire hard drive for ransom ← key**
- D. Display a message to prompt an action which may set off the virus

_Source: CCM_Unit1.pdf, p. 16 · General Overview · run 1 (asked 5)_  
_Evidence: “Viruses can take some typical actions: • Display a message to prompt an action which may set of the virus • Delete files inside the system into which viruses enter • Scramble data on a hard disk • Cause erratic screen behavior • Halt the system (PC) • Just replicate themselves to propagate further harm” — **found on cited page**_  
_⚑ heuristic: evidence does not clearly support the key; negative question (NOT/EXCEPT): check the key carefully_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ✅ (NOT question). All 3 distractors appear verbatim in CCM_Unit1.pdf p. 16 bullets; ransomware/disk encryption is not listed. Minor: PDF itself has typo "set of the virus". Low-overlap heuristic was a false alarm.

### Q3. How does the text distinguish between 'Online Stalkers' and 'Offline Stalkers' in the context of cyberstalking?

- A. Online stalkers use traditional methods like following victims, while offline stalkers use the internet to start interactions
- **B. Online stalkers aim to start the interaction with the victim directly with the help of the internet, while offline stalkers may begin the attack using traditional methods such as following the victim ← key**
- C. Online stalkers only target businesses, while offline stalkers only target individuals
- D. Online stalkers are always professional hackers, while offline stalkers are usually acquaintances

_Source: CCM_Unit1.pdf, p. 13 · General Overview · run 1 (asked 5)_  
_Evidence: “Online Stalkers: aim to start the interaction with the victim directly with the help of the internet. Offline Stalkers: the stalker may begin the attack using traditional methods such as following the victim, watching the daily routine of the victim.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q4. According to the text, how does a Denial-of-Service (DoS) attack differ from other cybercrimes in terms of its primary goal?

- A. Its goal is to gain unauthorized access to sensitive data for financial gain.
- **B. Its goal is to prevent intended users from using a service, rather than gaining unauthorized access to systems or data. ← key**
- C. Its goal is to modify legitimate programs to include a copy of itself.
- D. Its goal is to steal intellectual property such as copyrights and trade secrets.

_Source: CCM_Unit1.pdf, p. 16 · General Overview · run 1 (asked 5)_  
_Evidence: “The goal of DoS is not to gain unauthorized access to systems or data, but to prevent intended users (i.e., legitimate users) of a service from using it.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q5. Based on the provided text, what is the specific mechanism used in a 'Salami Attack' to commit financial crimes?

- A. Flooding a network with traffic to prevent legitimate access.
- **B. Making alterations so insignificant that they go unnoticed in a single case, such as deducting small amounts from many accounts. ← key**
- C. Inserting malicious code that activates only on a specific date.
- D. Using SMS messages to trick users into clicking malicious links.

_Source: CCM_Unit1.pdf, p. 17 · General Overview · run 1 (asked 5)_  
_Evidence: “The idea here is to make the alteration so insignificant that in a single case it would go completely unnoticed; For example a bank employee inserts a program, into the bank’s servers, that deducts a small amount of money (say Rs. 2/- or a few cents in a month) from the account of every customer.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q6. According to the provided text, what is the definition of 'Cybersquatting'?

- A. The act of forcefully taking control of a website by cracking passwords
- **B. Registering, selling, or using a business name with the intention of profuring from the goodwill of someone else's trademark ← key**
- C. Sending a large number of E-Mails to a victim to cause their account to collapse
- D. The passive monitoring of network activity to steal usernames and passwords

_Source: CCM_Unit1.pdf, p. 5 · General Overview · run 2 (asked 10)_  
_Evidence: “Cybersquatting means registering, business name with the intension of profuring from the goodwill of someone else's trademark.” — **NOT on cited page (77%); best match p. 5 (77%)**_  
_⚑ evidence not verified on cited page; similar to Q1 — different run, expected overlap; similar to Q9 — SAME QUIZ (possible duplicate); similar to Q26 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ⚠️ (misquoted source + typos). PDF CCM_Unit1.pdf p. 5 states: "Cybersquatting means registering, selling or using a domain name with the intent of profiting from the goodwill of someone else’s trademark." Key B says "business name" and "profuring"; evidence quote is not in the PDF. Objective text fix needed before use; NOT a duplicate of Q9.

### Q7. According to the provided text, how does a 'Salami Attack' or 'Salami technique' typically operate to commit financial crimes?

- A. By flooding the victim's network with traffic to prevent legitimate access
- **B. By making insignificant alterations, such as deducting small amounts from multiple accounts, that go unnoticed individually ← key**
- C. By inserting malicious code that activates only on a specific date to destroy data
- D. By spoofing email addresses to send vulgar messages to acquaintances

_Source: CCM_Unit1.pdf, p. 17 · General Overview · run 2 (asked 10)_  
_Evidence: “The idea here is to make the alteration so insignificant that in a single case it would go completely unnoticed; For example a bank employee inserts a program, into the bank’s servers, that deducts a small amount of money (say Rs. 2/- or a few cents in a month) from the account of every customer.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q8. What is the primary goal of a Denial-of-Service (DoS) attack as described in the excerpt?

- A. To gain unauthorized access to sensitive data stored on the system
- **B. To prevent intended users from using a service by making the resource unavailable ← key**
- C. To steal intellectual property such as copyrights and trade secrets
- D. To harvest phone numbers from the victim's contacts via SMS

_Source: CCM_Unit1.pdf, p. 16 · General Overview · run 2 (asked 10)_  
_Evidence: “The goal of DoS is not to gain unauthorized access to systems or data, but to prevent intended users (i.e., legitimate users) of a service from using it.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q9. According to the provided text, what is the specific definition of 'Cyberterrorism'?

- **A. The use of the Internet to conduct violent acts that result in, or threaten, loss of life or significant bodily harm, in order to achieve political or ideological gains through threat or intimidation. ← key**
- B. Any illegal act for which knowledge of computer technology is essential for a successful prosecution.
- C. A crime committed using a computer and the Internet to steal a person’s identity or sell contraband.
- D. The process of collecting personal information through e-mails or websites claiming to be legitimate.

_Source: CCM_Unit1.pdf, p. 18 · General Overview · run 2 (asked 10)_  
_Evidence: “Cyberterrorism is the use of the Internet to conduct violent acts that result in, or threaten, loss of life or significant bodily harm, in order to achieve political or ideological gains through threat or intimidation.” — **found on cited page**_  
_⚑ similar to Q1 — different run, expected overlap; similar to Q6 — SAME QUIZ (possible duplicate)_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ✅ (verbatim CCM_Unit1.pdf p. 18). NOT a duplicate of Q6 (older heuristic false positive).

### Q10. Based on the excerpt, how does a 'Trojan Horse' differ from a standard computer virus in terms of its presentation to the user?

- **A. A Trojan Horse appears to perform a desirable function but facilitates unauthorized access, whereas a virus 'infects' legitimate programs by modifying them. ← key**
- B. A Trojan Horse is a piece of code activated only when certain conditions are met, while a virus is always active.
- C. A Trojan Horse is used for financial crimes by deducting small amounts, while a virus is used for identity theft.
- D. A Trojan Horse is a type of phishing attack via SMS, while a virus is an email-based attack.

_Source: CCM_Unit1.pdf, p. 17 · General Overview · run 2 (asked 10)_  
_Evidence: “A Trojan Horse, Trojan for short, is a term used to describe malware that appears, to the user, to perform a desirable function but, in fact, facilitates unauthorized access to the user’s computer system.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ✅ with minor evidence gap: Trojan Horse is on p. 17; virus definition ("'infect' legitimate (valid) programs by modifying them") is on CCM_Unit1.pdf p. 16. Distractors cleanly wrong.

### Q11. According to the provided text, how do cybercrimes differ from most terrestrial crimes in terms of jurisdiction?

- A. They can only be committed within the physical borders of the victim's country.
- B. They require the perpetrator to be physically present in the jurisdiction where the crime occurs.
- **C. They can be committed in a jurisdiction without being physically present in it. ← key**
- D. They are always clearly illegal under all international laws.

_Source: CCM_Unit1.pdf, p. 4 · General Overview · run 2 (asked 10)_  
_Evidence: “they can be committed in a jurisdiction without being physically present in it” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q12. What is the definition of 'Smishing' as described in the excerpt?

- **A. A type of phishing attack conducted using SMS (Short Message Services) on cell phones. ← key**
- B. A method of stealing credit card details via automated phone call centers.
- C. The use of spyware to capture information from desktop computers.
- D. A logic bomb that activates on a specific date to disrupt networks.

_Source: CCM_Unit1.pdf, p. 12 · General Overview · run 2 (asked 10)_  
_Evidence: “Smishing (SMS phishing) is a type of phishing attack conducted using SMS (Short Message Services) on cell phones.” — **found on cited page**_  
_⚑ similar to Q26 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q13. According to the text, what is the primary purpose of a Logic Bomb?

- A. To infect legitimate programs by modifying them to include a copy of itself.
- B. To appear to perform a desirable function while facilitating unauthorized access.
- **C. To be activated upon the host network only when certain conditions are met. ← key**
- D. To flood a network with traffic to prevent legitimate network traffic.

_Source: CCM_Unit1.pdf, p. 17 · General Overview · run 2 (asked 10)_  
_Evidence: “A Logic Bomb is a piece of often-malicious code that is intentionally inserted into software. It is activated upon the host network only when certain conditions are met.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q14. According to the provided text, how is 'Cybersecurity' defined in the context of the Indian Information Technology Act (ITA) 2008?

- A. It refers exclusively to the physical security of server rooms and hardware devices.
- **B. It means protecting information, equipment, devices, computers, and communication devices from unauthorized access, use, disclosure, disruption, modification, or destruction. ← key**
- C. It is the practice of encrypting all data to prevent any form of internet access by unauthorized users.
- D. It involves the legal prosecution of cybercriminals under the Criminal Justice Resource Manual of 1979.

_Source: CCM_Unit1.pdf, p. 6 · General Overview · run 2 (asked 10)_  
_Evidence: “"Cybersecurity” means protecting information, equipment, devices, computer, computer resource, communication device and information stored therein from unauthorized access, use, disclosure, disruption, modification or destruction.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q15. Based on the excerpt, what distinguishes 'computer-related crime' from 'cybercrime' in a wider sense?

- **A. Computer-related crime is any illegal behavior committed by means of, or in relation to, a computer system or network, whereas cybercrime specifically targets the security of computer systems and data processed by them. ← key**
- B. Cybercrime is only committed by hobby hackers, while computer-related crime is committed by IT professionals.
- C. Computer-related crime is not punishable, while cybercrime is always punishable under international law.
- D. Cybercrime requires physical presence in the jurisdiction, while computer-related crime does not.

_Source: CCM_Unit1.pdf, p. 3 · General Overview · run 2 (asked 10)_  
_Evidence: “Note that in a wider sense, “computer-related crime” can be any illegal behavior committed by means of, or in relation to, a computer system or network; however, this is not cybercrime.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ✅ with minor evidence gap: evidence quotes only computer-related crime, omitting the cybercrime sentence right above it on CCM_Unit1.pdf p. 3. Both halves of key A match p. 3 verbatim.

### Q16. According to the provided text, what is the primary mechanism by which the Brador Trojan affects the Windows CE operating system?

- A. It replicates over Bluetooth connections using Cabir’s source code.
- **B. It creates a svchost.exe file in the Windows start-up folder to allow full control of the device. ← key**
- C. It hijacks the subscriber’s IP address to initiate unauthorized downloads.
- D. It exploits vulnerabilities in the GTP (General Packet Radio Service Tunneling Protocol).

_Source: CCM_Unit2.pdf, p. 5 · General Overview · run 3 (asked 5)_  
_Evidence: “Brador Trojan: It affects the Windows CE OS by creating a svchost.exe file in the Windows start-up folder which allows full control of the device.” — **found on cited page**_  
_⚑ similar to Q21 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q17. In the context of the Closed-Loop Environment for Wireless (CLEW) system, how is the transaction request transmitted from the bank to the cardholder?

- A. Via Short Message Service (SMS)
- **B. Directly to the authorized cardholder, not via SMS ← key**
- C. Through a public website hosted by the merchant
- D. Via an automated voice call requiring a PIN entry

_Source: CCM_Unit2.pdf, p. 7 · General Overview · run 3 (asked 5)_  
_Evidence: “The bank transmits the request to the authorized cardholder [not short message service (SMS)];” — **found on cited page**_  
_⚑ heuristic: evidence does not clearly support the key; similar to Q22 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ✅ (minor paraphrase: "Directly" is inferred; PDF CCM_Unit2.pdf p. 7 says "The bank transmits the request to the authorized cardholder [not short message service (SMS)]"). Heuristic flag is a false alarm.

### Q18. According to the provided text, what is the primary security risk associated with lost or stolen mobile hand-held devices in a corporate environment?

- A. The financial cost of replacing the physical hardware device
- **B. The loss of content that can lead to sabotage, exploitation, or damage to professional integrity ← key**
- C. The automatic deletion of corporate data upon device loss
- D. The inability to connect to the corporate network due to IP address changes

_Source: CCM_Unit2.pdf, p. 21 · General Overview · run 3 (asked 5)_  
_Evidence: “it is often not the value of the hand-held device that is important but rather the content that, if lost or stolen, can put a company at a serious risk of sabotage, exploitation or damage to its professional integrity” — **found on cited page**_  
_⚑ similar to Q25 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q19. Which two algorithms are identified in the text as typically used to implement strong encryption of database files on mobile devices?

- A. RSA and DES
- **B. Rijndael (AES) and Multi-Dimensional Space Rotation (MDSR) ← key**
- C. Blowfish and Twofish
- D. SHA-256 and MD5

_Source: CCM_Unit2.pdf, p. 22 · General Overview · run 3 (asked 5)_  
_Evidence: “Two algorithms that are typically used to implement strong encryption of database files: • Rijndael (pronounced Rain-dahl or Rhine-doll), a block encryption algorithm, chosen as the new Advanced Encryption Standard (AES) for block ciphers by the National Institute of Standards and Technology (NIST). • The other algorithm used to implement strong encryption of database files is the Multi-Dimensiona” — **found on cited page**_  
_⚑ similar to Q24 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ✅ (minor: GenQuiz truncated evidence at 400 chars ending "Multi-Dimensiona"; PDF CCM_Unit2.pdf p. 22 has full "Multi-Dimensional Space Rotation (MDSR) algorithm developed by Casio.").

### Q20. According to the provided text, what is the recommended method to protect against port scanning attacks on mobile devices such as pocket PCs or Smartphones?

- A. Disabling the Bluetooth adapter permanently
- **B. Using software that traps unauthorized incoming data packets and prevents the device from revealing its existence and ID ← key**
- C. Encrypting all data files using the Rijndael algorithm
- D. Reporting the incident to the nearest cyberpolice cell

_Source: CCM_Unit2.pdf, p. 13 · General Overview · run 3 (asked 5)_  
_Evidence: “Protecting against port scanning requires software that can trap unauthorized incoming data packets and prevent a mobile device from revealing its existence and ID.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q21. According to the provided text, what is the primary mechanism by which the Brador Trojan compromises a device running Windows CE?

- A. It replicates over Bluetooth connections using Cabir’s source code.
- **B. It creates a svchost.exe file in the Windows start-up folder to allow full control of the device. ← key**
- C. It hijacks the subscriber’s IP address to initiate unauthorized downloads.
- D. It exploits vulnerabilities in the GPRS Tunneling Protocol (GTP).

_Source: CCM_Unit2.pdf, p. 5 · General Overview · run 4 (asked 10)_  
_Evidence: “d. Brador Trojan: It affects the Windows CE OS by creating a svchost.exe file in the Windows start-up folder which allows full control of the device.” — **found on cited page**_  
_⚑ similar to Q16 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q22. In the context of the Closed-Loop Environment for Wireless (CLEW) system described, how is the transaction request transmitted to the authorized cardholder?

- A. Via Short Message Service (SMS)
- B. Directly from the merchant to the cardholder's mobile device
- **C. The bank transmits the request to the authorized cardholder ← key**
- D. Through an automated voice prompt requiring a PIN entry

_Source: CCM_Unit2.pdf, p. 7 · General Overview · run 4 (asked 10)_  
_Evidence: “2. The bank transmits the request to the authorized cardholder [not short message service (SMS)];” — **found on cited page**_  
_⚑ similar to Q17 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ✅ (minor grammar mismatch: options A/B/D are prepositional phrases, C is a clause, though unambiguously C from CCM_Unit2.pdf p. 7).

### Q23. According to the provided text, what is the primary distinction between Bluesnarfing and Bluebugging in terms of the attacker's capabilities?

- A. Bluesnarfing involves sending unsolicited messages, while Bluebugging involves unauthorized access to data.
- **B. Bluesnarfing allows unauthorized access to data such as calendars and contacts, while Bluebugging allows remote access to use the phone's features without user attention. ← key**
- C. Bluesnarfing is a harmless prank, while Bluebugging is a criminal offense involving financial theft.
- D. Bluesnarfing targets car stereos, while Bluebugging targets PDAs exclusively.

_Source: CCM_Unit2.pdf, p. 20 · General Overview · run 4 (asked 10)_  
_Evidence: “Bluesnarfing: It is the unauthorized access from a wireless device through a Bluetooth connection between cell phones, PDAs and computers. This enables the attacker to access a calendar, contact list, SMS and E-Mails as well as enable attackers to copy pictures and private videos. Bluebugging: It allows attackers to remotely access a user’s phone and use its features without user’s attention.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q24. Which two encryption algorithms are identified in the text as typically used to implement strong encryption of database files on mobile devices?

- A. RSA and DES
- **B. Rijndael (AES) and Multi-Dimensional Space Rotation (MDSR) ← key**
- C. Blowfish and Twofish
- D. SHA-256 and MD5

_Source: CCM_Unit2.pdf, p. 22 · General Overview · run 4 (asked 10)_  
_Evidence: “Two algorithms that are typically used to implement strong encryption of database files: • Rijndael (pronounced Rain-dahl or Rhine-doll), a block encryption algorithm, chosen as the new Advanced Encryption Standard (AES) for block ciphers by the National Institute of Standards and Technology (NIST). • The other algorithm used to implement strong encryption of database files is the Multi-Dimensiona” — **found on cited page**_  
_⚑ similar to Q19 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ✅ (same 400-char evidence truncation as Q19; PDF CCM_Unit2.pdf p. 22 has full MDSR name).

### Q25. According to the text, what is the primary security risk associated with lost or stolen mobile hand-held devices in a corporate environment?

- A. The financial cost of replacing the physical hardware device
- **B. The potential exposure of sensitive content that can lead to sabotage or damage to professional integrity ← key**
- C. The automatic deletion of all corporate data upon device loss
- D. The inability to connect to the corporate network due to IP address changes

_Source: CCM_Unit2.pdf, p. 21 · General Overview · run 4 (asked 10)_  
_Evidence: “owing to a general lack of security in mobile devices, it is often not the value of the hand-held device that is important but rather the content that, if lost or stolen, can put a company at a serious risk of sabotage, exploitation or damage to its professional integrity” — **found on cited page**_  
_⚑ similar to Q18 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q26. What is the definition of 'Smishing' as described in the provided text?

- A. A technique using voice calls to trick victims into revealing personal information
- **B. A criminal offense using SMS text messages to deliver a lure message to get the victim to reveal personal information ← key**
- C. A method of hacking Bluetooth connections to steal address book information
- D. A type of malware that encrypts database files on mobile devices

_Source: CCM_Unit2.pdf, p. 18 · General Overview · run 4 (asked 10)_  
_Evidence: “Smishing uses cell phone text messages to deliver a lure message to get the victim to reveal his/her PI.” — **found on cited page**_  
_⚑ similar to Q6 — different run, expected overlap; similar to Q12 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q27. According to the text, what is the primary technical reason why LDAP is considered a 'lightweight' version of the Directory Access Protocol (DAP)?

- A. It operates exclusively on the public Internet rather than an Intranet
- **B. It does not include security features in its initial version ← key**
- C. It requires a larger amount of code to function
- D. It is designed specifically for Remote Access Servers (RAS)

_Source: CCM_Unit2.pdf, p. 12 · General Overview · run 4 (asked 10)_  
_Evidence: “LDAP is a light weight (smaller amount of code) version of Directory Access Protocol (DAP) because it does not include security features in its initial version.” — **mostly on cited page (100% of words)**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ✅ faithful to CCM_Unit2.pdf p. 12 (PDF splices a diagram caption into the sentence; GenQuiz cleaned it). Owner note: in general CS, LDAP is also lightweight vs DAP because it runs over TCP/IP rather than OSI; decide whether to add a teaching caveat.

### Q28. In the context of mobile device security challenges, what are the two specific types of challenges presented as the number of mobile device users increases?

- A. Hardware failures and software obsolescence
- **B. Microchallenges at the device level and macrochallenges at the organizational level ← key**
- C. Physical theft and data encryption failures
- D. Network latency and bandwidth limitations

_Source: CCM_Unit2.pdf, p. 8 · General Overview · run 4 (asked 10)_  
_Evidence: “As the number of mobile device users increases, two challenges are presented: 1. at the device level called “microchallenges” and 2. at the organizational level called “macrochallenges”” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q29. Based on the provided text, how does 'Bluesnarfing' differ from 'Bluesnarfing' in terms of the attacker's interaction with the device?

- A. Bluesnarfing involves unauthorized access to copy data like calendars and contacts, while the other term is not defined in the text
- B. Bluesnarfing is a harmless act of hijack, while the other term involves copying private data
- C. Bluesnarfing is a harmless act of hijack, while the other term involves unauthorized access to copy data
- **D. Bluesnarfing involves copying data, while the other term involves remotely accessing the phone without user's awareness ← key**

_Source: CCM_Unit2.pdf, p. 0 · — · run 4 (asked 10)_  
_Evidence: “Bluesnarfing: It is the unauthorized access from a wireless device through a Bluetooth connection between cell phones, PDAs and computers. This enables the attacker to access a calendar, contact list, SMS and E-Mail as well as enables attackers to copy pictures and private data. ... The other term: It is a piece of software that allows attackers to remotely access a user's phone and use its featur” — **NOT on cited page (0%); best match p. 20 (91%)**_  
_⚑ evidence not verified on cited page_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ❌ DEFECTIVE: compares 'Bluesnarfing' with 'Bluesnarfing'; options use placeholder "the other term"; stored page was 0 (real page: CCM_Unit2.pdf p. 20, which defines Bluebugging); evidence splices Car Whisperer's "It is a piece of software that". Now blocked by `malformedIssues` and page-0 bug fixed.

### Q30. According to the text, what is the primary function of a hardware keylogger when installed on an ATM machine?

- A. To encrypt the data stored in the ATM's memory
- **B. To capture ATM Cards’ PINs by registering each keypress ← key**
- C. To prevent unauthorized access to the ATM's physical hardware
- D. To transmit transaction data to a remote server for auditing

_Source: CCM_Unit3.pdf, p. 8 · Keyloggers and Spywares · run 5 (asked 5)_  
_Evidence: “Cybercriminals install such devices on ATM machines to capture ATM Cards’ PINs.” — **found on cited page**_  
_⚑ similar to Q35 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q31. Which of the following best describes the mechanism of a Smurf attack as defined in the provided text?

- A. It involves sending fragmented or invalid packets to crash the target OS
- **B. It floods a target system via spoofed broadcast ping messages ← key**
- C. It uses botnets to send unsolicited bulk emails to numerous recipients
- D. It exploits bugs in TCP/IP fragmentation reassembly code to hang the system

_Source: CCM_Unit3.pdf, p. 20 · General Overview · run 5 (asked 5)_  
_Evidence: “Smurf attack: This is a type of DoS attack that floods a target system via spoofed broadcast ping messages.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q32. According to the provided text, what is the primary function of a Trojan Horse in the context of malware classification?

- A. To replicate itself and spread from one computer system to another
- **B. To appear to perform a desirable function while facilitating unauthorized access to the user’s computer system ← key**
- C. To obscure the fact that a system has been compromised by hiding its presence
- D. To bypass normal authentication by securing remote access while remaining undetected

_Source: CCM_Unit3.pdf, p. 10 · General Overview · run 5 (asked 5)_  
_Evidence: “A Trojan Horse,[14] Trojan for short, is a term used to describe malware that appears,to the user, to perform a desirable function but, in fact, facilitates unauthorized access to the user’s computer system” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q33. Which tool is described in the text as being used to detect and display SSIDs that are not being broadcast?

- A. NetStumbler
- B. Airsnort
- **C. Kismet ← key**
- D. CowPatty

_Source: CCM_Unit3.pdf, p. 29 · General Overview · run 5 (asked 5)_  
_Evidence: “Kismet: This tool detects and displays SSIDs that are not being broadcast which 0is very critical in finding wireless networks.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ✅ (CCM_Unit3.pdf p. 29 literally contains OCR typo "which 0is very critical"). Option list has NetStumbler, Airsnort, Kismet, CowPatty (no ambiguity with Wireshark on p. 30).

### Q34. According to the provided text, what is the specific function of the tool CowPatty in the context of wireless network security?

- A. It is used to sniff and crack WEP keys.
- **B. It is a brute force tool for cracking WPA-PSK. ← key**
- C. It scans wireless and Ethernet data with robust filtering capabilities.
- D. It detects and displays SSIDs that are not being broadcast.

_Source: CCM_Unit3.pdf, p. 30 · General Overview · run 5 (asked 5)_  
_Evidence: “CowPatty: This tool is used as a brute force tool for cracking WPA-PSK and is considered to be the “New WEP” for home wireless security.” — **found on cited page**_  
_⚑ similar to Q37 — different run, expected overlap; similar to Q41 — different run, expected overlap; similar to Q43 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q35. According to the provided text, what is the primary function of hardware keyloggers when installed on ATM machines?

- A. To encrypt the data stored in the ATM's memory
- **B. To capture ATM Cards’ PINs by registering each keypress ← key**
- C. To prevent unauthorized physical access to the ATM
- D. To transmit transaction data to the bank's server faster

_Source: CCM_Unit3.pdf, p. 8 · Keyloggers and Spywares · run 6 (asked 10)_  
_Evidence: “Cybercriminals install such devices on ATM machines to capture ATM Cards’ PINs.” — **found on cited page**_  
_⚑ similar to Q30 — different run, expected overlap_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q36. In the context of DoS attacks described in the text, what characterizes a Smurf attack?

- A. It uses fragmented or invalid packets sent directly to the target
- **B. It floods a target system via spoofed broadcast ping messages ← key**
- C. It exploits a bug in TCP/IP fragmentation reassembly code to hang the system
- D. It consumes CPU time by processing illegal packets on Windows-based machines

_Source: CCM_Unit3.pdf, p. 20 · General Overview · run 6 (asked 10)_  
_Evidence: “Smurf attack: This is a type of DoS attack that floods a target system via spoofed broadcast ping messages.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q37. According to the provided text, what is the specific function of the tool 'CowPatty' in the context of wireless network security?

- A. It is used to sniff and crack WEP keys easily.
- **B. It is a brute force tool for cracking WPA-PSK. ← key**
- C. It scans wireless and Ethernet data with robust filtering capabilities.
- D. It detects and displays SSIDs that are not being broadcast.

_Source: CCM_Unit3.pdf, p. 30 · General Overview · run 6 (asked 10)_  
_Evidence: “CowPatty: This tool is used as a brute force tool for cracking WPA-PSK and is considered to be the “New WEP” for home wireless security.” — **found on cited page**_  
_⚑ similar to Q34 — different run, expected overlap; similar to Q41 — SAME QUIZ (possible duplicate); similar to Q43 — SAME QUIZ (possible duplicate)_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q38. Which of the following tools is described in the text as a remote flooder and bomber developed in Delphi?

- A. Jolt2
- B. Nemesy
- C. Targa
- **D. SomeTrouble ← key**

_Source: CCM_Unit3.pdf, p. 20 · General Overview · run 6 (asked 10)_  
_Evidence: “5. SomeTrouble: It is a remote flooder and bomber. It is developed in Delphi.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q39. According to the text, what is the primary function of a Rootkit?

- A. To spread from one computer system to another with a particular behavior
- **B. To obscure the fact that a system has been compromised ← key**
- C. To appear to perform a desirable function while facilitating unauthorized access
- D. To bypass normal authentication and secure remote access while remaining undetected

_Source: CCM_Unit3.pdf, p. 10 · General Overview · run 6 (asked 10)_  
_Evidence: “Rootkits is a software system that consists of one or more programs designed to obscure the fact that a system has been compromised.” — **mostly on cited page (93% of words)**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ✅ (CCM_Unit3.pdf p. 10 has missing space "obscurethe", explaining 0.81 trigram match).

### Q40. In the context of wireless network hacking tools, what specific capability is attributed to Kismet?

- A. It is used to sniff and crack WEP keys easily
- **B. It detects and displays SSIDs that are not being broadcast ← key**
- C. It is a brute force tool for cracking WPA-PSK
- D. It scans wireless and Ethernet data with robust filtering capabilities

_Source: CCM_Unit3.pdf, p. 29 · General Overview · run 6 (asked 10)_  
_Evidence: “Kismet: This tool detects and displays SSIDs that are not being broadcast which 0is very critical in finding wireless networks.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ✅ (CCM_Unit3.pdf p. 29 typo "0is" copied verbatim). Unambiguous (Wireshark/Ethereal description is D).

### Q41. According to the provided text, what is the primary function of the tool 'Airsnort' in the context of wireless network security?

- A. It is used to detect and display SSIDs that are not being broadcast.
- B. It is a brute force tool specifically for cracking WPA-PSK keys.
- **C. It is used to sniff and crack WEP keys. ← key**
- D. It scans wireless and Ethernet data with robust filtering capabilities for 802.11 management Beacons.

_Source: CCM_Unit3.pdf, p. 30 · General Overview · run 6 (asked 10)_  
_Evidence: “Airsnort: This tool is very easy and is usually used to sniff and crack WEP keys” — **found on cited page**_  
_⚑ similar to Q34 — different run, expected overlap; similar to Q37 — SAME QUIZ (possible duplicate)_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q42. Based on the text, how does a Trojan Horse differ from viruses or worms in terms of replication?

- A. Trojans replicate themselves faster than viruses.
- **B. Trojans do not replicate themselves, whereas viruses and worms do. ← key**
- C. Trojans require a host file to replicate, while worms are standalone.
- D. Trojans and viruses both replicate, but worms do not.

_Source: CCM_Unit3.pdf, p. 14 · General Overview · run 6 (asked 10)_  
_Evidence: “Unlike viruses or worms, Trojans do not replicate themselves but they can be equally destructive.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ✅ content (CCM_Unit3.pdf p. 14). ⚠️ WITHIN-QUIZ DUPLICATE with Q44 in run 6 — keep Q42, drop Q44.

### Q43. According to the provided text, what is the specific function of the tool 'Nemesy' in the context of DoS attacks?

- A. It is a remote flooder and bomber developed in Delphi.
- **B. It generates random packets of spoofed source IP to enable the attacker to launch a DoS attack. ← key**
- C. It is a program that can be used to run eight different DoS attacks.
- D. It sends large packets of ICMP to a remote target network.

_Source: CCM_Unit3.pdf, p. 20 · General Overview · run 6 (asked 10)_  
_Evidence: “2. Nemesy : This program generates random packets of spoofed source IP to enable the attacker to launch DoS attack.” — **found on cited page**_  
_⚑ similar to Q34 — different run, expected overlap; similar to Q37 — SAME QUIZ (possible duplicate)_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: 

### Q44. Based on the text, what is the primary characteristic of a Trojan Horse regarding its replication capabilities compared to viruses or worms?

- A. Trojans replicate themselves more rapidly than viruses.
- **B. Trojans do not replicate themselves but can be equally destructive. ← key**
- C. Trojans require a host file to replicate, unlike worms.
- D. Trojans replicate only when connected to a wireless network.

_Source: CCM_Unit3.pdf, p. 14 · General Overview · run 6 (asked 10)_  
_Evidence: “Unlike viruses or worms, Trojans do not replicate themselves but they can be equally destructive.” — **found on cited page**_  

- [ ] ✅ correct  - [ ] ❌ wrong key  - [ ] ⚠️ unclear / badly worded  
  Notes: Verified ✅ content (CCM_Unit3.pdf p. 14). ⚠️ WITHIN-QUIZ DUPLICATE with Q42 in run 6 (exact same evidence sentence, reworded question & key). Now caught by updated `questionMapper.isDuplicatePair`.
