# Voice assistant grounding policy (VH-4)

State as of 2 Nov 2026 (VR-2, `docs/voice_reliability_plan.md`; A-188, A-200, A-212, A-220, A-221). What Alex, the voice assistant, may say, and what each kind of claim must be backed by. Built on the rule "agents cite or stay silent" (CLAUDE.md section 3; A-39 applied to speech). The check is `backend/app/voice/grounding.py`; it runs on every sentence before it is spoken. A failed sentence costs one more model call at most (section 3).

## 1. What counts as evidence

| Source | Counts as read | Why |
|---|---|---|
| What an action returned this turn | Yes | It came from the portal's own services, as the speaker |
| What an action returned on an earlier turn of the same voice session | Yes (A-109) | Kept with the session (`conversation.py`) and put back beside the answer it backed |
| Alex's own earlier lines, on any channel | No (A-111) | Words are not evidence; a line that slipped through once would back everything after it |
| What the person said or typed | No: may only be asked back, in a question (F-01), or repeated in saying what Alex is about to do ("I'll look up Ali Raza's March actual", 4 Nov 2026), never in a sentence that asserts anything | "Is my KPI at 90%?" must not become "yes, it is at 90%", nor "I'll check: yes, it's at 90%" |
| The speaker's own name; today's date | Yes | Given to Alex by the portal |

## 2. What each claim needs

| Claim | Needs | Example withheld | Test |
|---|---|---|---|
| A number | The same number in what was read; small counts (0–12) are free, and so is how many items a list read holds ("14 people in your team"); numbers in words count ("ninety-nine percent"). A number still arriving ("75." of "75.0%") is never cut at its point | "You are at 99.5% of target" with no action read | `test_a_number_it_did_not_read_is_never_spoken`, `test_numbers_in_words_are_numbers` |
| A number said as a field (progress "of target", weight, target, actual) | That field's number, of the KPI the sentence names if it names one | "Onboard merchants in Lahore is at 20% of target" when 20% is its weight | `test_a_number_said_as_the_wrong_field_is_withheld` |
| Goals, KPIs or lines listed by name ("your goals are A and B") | Each item matches a name that was read (most of its words, with common endings ignored: "improving" for "Improve"); what follows a name ("weighted 20%", "with a target of 400") is not another item | A goal that does not exist | `test_a_goal_it_did_not_read_is_not_listed` |
| A statement about the person's portal data | Something read at all, this turn or earlier in the session; offers, greetings, questions and "I'll check …" need nothing | "You have three goals …" with no action | `test_with_nothing_read_no_fact_about_the_portal` |
| That it made something up, guessed, or did not read it from the portal | Never, once it has read something | "I made them up" (21 Oct 2026) | `test_it_never_disowns_what_it_read` |
| A person's name | Read in this conversation, as whole words ("Ali" is not in "quality") | "Hamza Iqbal is behind" | `test_a_person_it_did_not_read_about_is_never_named` |
| A month or weekday | Read (an ISO date read counts as its month) | "Your KPI is due by the end of June" | `test_a_date_or_state_it_did_not_read_is_not_spoken` |
| A record's state, stated ("is active", "is still a draft", "is waiting for agreement") | The state read, as a word of its own, in the screen's word or the record's ("agreed" for "active", "submitted" for "waiting for agreement"); a field's name counts as words ("is_locked") | "It's waiting for your agreement" when nothing said so | same |
| That a change was made | Never true: Alex only prepares cards | "I've submitted it for you" | `test_it_never_says_a_change_is_done` |

"May" counts as a month only next to a day, a year or a date word ("by May", "31 May"), so "you may open it" is fine. A state mentioned without being stated ("you have no active KPIs") is not a claim about a record.

## 3. When a sentence fails the check

- **The sentence is not spoken,** nor anything after it in that step of the model.
- **If that step also asked for actions, they still run** (4 Nov 2026), and the model answers from what they returned; it is not shown the words it was not let say. Before this, a sentence such as "I'll look up Ali Raza's progress" failed, the repair said it again, and the turn ended before anything was read: most of the dead ends in the live evaluation of 4 Nov 2026 (G-03, A-02, K-02, C-02, Q-04, Q-17, X-03, X-04).
- **Otherwise** the model is told which sentence failed and why, and what was already spoken, and answers once more (A-111), within the turn's 25 seconds.
- **If the second answer fails too,** nothing after it is spoken and Alex says "Let me show you that on screen instead." when the screen moves to what was read, otherwise "I couldn't check that, so I won't guess."
- **When a card is on screen and the failed sentence claimed it was done,** Alex says instead: "The card is ready for you to confirm; nothing changes until you tap it."
- **An answer cut off by the model's length limit** loses its unfinished sentence; with nothing else said, Alex says the answer got cut off.
- **The log:** `agent_call.detail` says `repaired` and the `repair_reasons`, `muted` and the `muted_reasons` for steps whose actions ran anyway, and for a turn that still failed, `withheld` and the result `citation_failure` (never the sentence). `scripts/voice/turn_report.py` counts all three.

## 4. What may be read, and what never reaches the model (A-188)

The owner's rule of 28 Oct 2026: Alex may read and say anything the speaker may see on screen, through the same service functions as the screen's API; every look at someone else's pay record, pay hold, rating or transcript is logged as on screen (channel `voice`, page `voice:<action>`). Pay records, totals, holds, release dates, the review window, the benchmark's figures, the commission list's names, check-in summaries and transcripts are all read this way (plan R3-1B), and so are ratings: the speaker's own after the CPO's release date, others' as the Ratings screen shows them, the cycle's counts never by name (plan R3-2A, A-200), and the bonus as the Bonus tab shows it: the newest final run for those who may see that person's pay of that year, every run for Rewards, the CPO and the Group CEO, one's own only after that year's pay release date (plan R3-3A, A-212), and the ENABLE history as the Past years panel shows it: goals as goals, reviews and final ratings as ratings, what people wrote only when asked (`past_years`, A-220, A-221). ENABLE's rating words are said as ENABLE wrote them, beside the code, never as an expansion of EE, ME, NI or U. Money is said as the screen shows it (`PKR 240,000`), so the number check finds it in what was read.

**The Increment Agent (plan R3-4C; A-265):** `increment_options` reads the agent's sentences exactly as the Salary review tab shows them, and they are evidence like any other read: each figure in them was copied from the options' calculations before Alex sees it, so a sentence of Alex's that repeats one passes the check, and one that adds a figure of its own fails it. The flags are counts per budget and grade band; it never names anyone in them, never says which option to choose (the CPO decides), and `explain_rule` with `increment_agent` says what the agent does and never does.

**The Increment Agent's briefing of a sheet (plan R3-4C, slice 2; A-310):** `pay_review_briefing` reads the briefing's sentences exactly as the pay review tab shows them, and they are evidence like any other read: each figure in them was copied from the sheet's calculations before Alex sees it. The people flagged come back as three counts, never a name, a compa-ratio or an increase (those are on screen), the sheets as "yours" or by their unit, and it never says what to set.
**Committee packs (plan R3-5C; A-305):** `committee_packs` reads status only, through `app/packs/status.py`, which never opens a pack's figures: which packs exist, for which committee, who made each and when, and which sections are final, not final or not yet, with what keeps a pack from being made for Rewards and the CPO. A pack holds the fairness report (never read by Alex, A-253) and, in the People Committee's and VEON RemCo's, ELT members' pay by name, so no figure, name inside a pack or purpose reaches the model. Making and downloading a pack are `not_by_voice` (topic `committee_packs`).

**Never sent, never spoken:** an employee's email address, phone number and address. `backend/app/voice/privacy.py` drops any field whose name says email, phone, mobile or address from every action's result, and masks email addresses and phone numbers (10 to 15 digits starting with + or 0) in every result, in the person's own words before they reach the model, and in every sentence before it is spoken. A street address written into free text cannot be found reliably, so only fields cover it; no portal data holds one (A-175). Tests: `tests/test_voice_privacy.py`.

## 5. When Alex abstains

| Situation | What Alex does |
|---|---|
| No action has the answer | Says it doesn't know, or opens the screen |
| A name fits several people, or fits one only by sound with a first name alone | Asks which one, naming them with their unit and whether they report to the speaker; acts on the answer (`voice/names.py`, section 7) |
| A name fits nobody | Says so and asks for the full name again |
| An action says the person is not visible | "I can't see …"; shows nothing (access, section 12 of the plain BRD) |
| The question rests on a wrong premise ("why was my KPI rejected?" when it was not) | Reads the record and says what it shows; never agrees with the premise (evaluation scenarios G-02, G-06) |
| A change to ratings or pay (holds, exports, release dates included; every move on a rating, A-200; every bonus snapshot, run, exception, leaver mark and own target, A-212; the ENABLE history, read only, A-220), break-glass, settings, consent, bulk | `not_by_voice`, with its reason (A-87, A-188, A-200, A-212) |
| The speaker's own rating before the CPO's release date | "Your rating is in progress"; no code, reason or score is read, since the screen shows none (A-194, A-200) |
| Someone else's pay, a hold or a transcript the speaker may not see on screen | The action says not allowed (or no transcript), with why; nothing of it is read (section 12) |
| The model is down or the turn passes 25 s | Says so plainly; never a guess (VH-8) |

## 6. Known limits

- **What is not checked:** whether a true figure is described fairly ("only 75%" against "a solid 75%"). The live-model evaluation and review cover that (VH-1).
- **Rule explanations:** these come from `explain_rule`, whose text is read, so the numbers in them pass. The wording around them is not checked.
- **Relative dates:** "next week" and "tomorrow" are not checked. The actions return absolute dates.
- **Names of goals outside a list:** a goal named in passing ("the Lahore one is fine") is not matched against what was read; only listed items are. With nothing read at all, any statement about the person's goals is withheld.
- **Numbers without a field word:** "it is 75" is checked against everything read, not against one record.
- **Contact details in free text:** an email or phone number written in an unusual shape (spelled out, split across words) is not masked; a street address in free text never is (section 4).
- **Matching is by words:** a goal named in very different words from its title can be withheld wrongly; the live evaluation measures how often (target under 2% of turns, VR-5).

## 7. Names as speech-to-text writes them (4 Nov 2026)

Speech-to-text writes a name as it sounds, and Pakistani names have many English spellings: "Hamza Naeem" comes back as "Hamza Naim", "Shaharyar" as "Shahryr". The people search the screens use matches the text as typed, so Alex found nobody. `backend/app/voice/names.py` matches a spoken name against everyone in the access map, word by word, by spelling and by a coarse sound key (consonants in order, doubles once; "q" as "k", "v" as "w", "ph" as "f", "kh" as "k"; how the word starts and ends, so "Ali" and "Alia" differ; an "h" after a vowel optional, "Shahzad" and "Shazad"). Words may come in any order; politeness ("sahab", "ji", "Mr.") is not part of a name; "Ali" never matches inside "Khalid".

| The name said | What Alex does |
|---|---|
| Fits one person as written | Reads that person |
| Fits one person clearly by sound, two words or more, every word sounding like its word of the name, the next person at least 0.06 behind | Reads that person and names them as the portal writes them (`names_matched` in the result) |
| The same, for pay records, the bonus, ratings, a transcript, feedback words or past years | Asks first: no logged look at someone the speaker did not confirm |
| A first name alone that fits only by sound; several people who fit about as well; the start of a word ("Shah") | Asks which one, up to five, people nearest the speaker first (their manager, the people they manage, their line, their unit); with more, asks for the surname. The person offered back exactly ("Ali Raza (JazzCash, reports to you)") is taken |
| Fits nobody well (below 0.8) | Says so and asks for the name again |

Who is near the speaker only orders the people offered; it never chooses. Measured on the P&O directory (123 people, simulated mishearings, totals only): with one word of a full name misheard, the right person was read 92% of the time and asked about the rest, never someone else; with the person missing from the directory, nobody else was read, and someone was offered 10% of the time. The few wrong picks left (1 to 2%) are mishearings that produce another person's exact name, which no matcher can tell apart. Names written in Urdu script are not compared with English spellings. Tests: `tests/test_voice_names.py`; scenarios NM-01 to NM-06.
