# UPSC MCQ Practice

A book-wise test series for the **UPSC Civil Services Preliminary Examination**. Each standard book is
turned into chapter-wise MCQs in real UPSC style (multi-statement, pairs, chronology,
Statement-I / Statement-II and direct questions), each with an explanation and a memory trick.

**Books so far**

| Book | Tests | Questions |
|---|---|---|
| Modern Indian History (follows the chapter plan of *A Brief History of Modern India*, Spectrum) | 40 | 885 |
| Indian Polity (follows the chapter plan of *Indian Polity*, M. Laxmikanth, 8th ed., plus ready-reckoner tests) | 98 | 1930 |

The questions are original and written for practice. This is an independent study project, not affiliated
with any author or publisher.

It is plain HTML, CSS and vanilla JavaScript: no frameworks, no build step, no external scripts
(only an optional Google Fonts stylesheet, with system font fallbacks).

- `index.html` is the library page that lists every book from `data/books.json`.
- `quiz.html?book=<id>` is the test app for one book. Progress, bookmarks, mistakes and history are kept
  per book; theme and text size are shared.

## Features

- **Dashboard**: total chapters and questions, your stats (tests taken, questions attempted, accuracy,
  average score, coverage), a card to resume the test in progress, quick starts, your weakest chapters
  and recent attempts.
- **Chapters**: units as sections, chapter cards with question count, best score, attempts and coverage,
  a title search, and a **Unit test** per unit (all of the unit's questions or 50 random ones,
  whichever is fewer, at 1.2 minutes a question).
- **Mocks**: Full Mock (100 Q, 120 min), Mini Mock (50 Q, 60 min) and Quick Drill (20 Q, 24 min).
  Mock questions are drawn from every chapter in proportion to its size.
- **Custom test builder**: pick chapters (one by one, by unit, or all), draw from all, unseen or
  previously wrong questions, set the count, the timer and the mode.
- **Two modes for every test**
  - *Exam mode* (CBT style): countdown, question palette, mark for review, clear response, save & next,
    a submit summary and auto-submit when the time runs out.
  - *Practice mode*: the answer, explanation and trick appear the moment you choose. It is still scored.
- **Marking**: +2 correct, −0.66 wrong, 0 skipped. Results show net score out of the maximum, correct,
  wrong and skipped counts, accuracy, time taken, and a unit and chapter breakdown for multi-chapter tests.
- **Question palette** with NTA-style statuses (not visited, not answered, answered, marked for review,
  answered & marked) and a legend. A right sidebar on desktop, a bottom sheet on phones and tablets.
- **Results**: a score ring, then a full review with filters (All, Correct, Wrong, Skipped, Marked),
  your answer against the correct one, the explanation and the trick. *Retry wrong questions* and
  *Retake test* buttons.
- **Bookmarks** (star any question during or after a test) and a **Mistakes bank** (wrong answers go in,
  a later right answer takes them out). Both can be practised as tests.
- **History** of the last 50 attempts; open any one to review it.
- **Saved on the device** in `localStorage` (keys start with `upsc_<book id>_`): progress, bookmarks, mistakes,
  history, settings and the test in progress. A reload resumes the test with the time it had left; the
  clock pauses while the test page is closed.
- **Settings**: theme (auto, light, dark; auto follows the system), text size, shuffle question order,
  export and import of progress as JSON, and reset with confirmation.
- **Keyboard shortcuts in a test**: `1`–`4` or `A`–`D` choose, `N` / `→` next, `P` / `←` previous,
  `M` mark for review, `Shift`+`B` or `S` bookmark, `?` help, `Esc` closes the palette.
  (Plain `B` selects option B, so bookmarking uses `Shift`+`B`.)
- **Accessible**: keyboard navigation, visible focus, labelled controls, live announcements, good
  contrast in both themes, and reduced motion respected.
- Hash routes (`#/home`, `#/chapters`, `#/builder`, `#/test`, `#/result/<id>`, `#/bookmarks`,
  `#/mistakes`, `#/history`, `#/settings`, `#/about`), so the back button works. Leaving a test asks first.

## Run it locally

Browsers do not let a page opened as a file (`file://`) load the question data, so use a small local server:

```bash
cd site
python3 -m http.server 8000
# then open http://localhost:8000
```

## Publish on GitHub Pages

Put the contents of this folder at the root of the repository and enable **Settings → Pages →
Deploy from a branch** (the root folder). The empty `.nojekyll` file makes Pages serve the files as they
are. All paths are relative, so the site also works from a project sub-path.

## Files

```
index.html                 library page (all books)
quiz.html                  test app shell, icon sprite, no-flash theme script
css/style.css              all styles (light and dark tokens, responsive layout)
js/app.js                  the app: data, storage, router, views, test engine
data/books.json            the list of books (id, title, source note, counts)
data/books/<id>.json       one question bank per book
favicon.svg
.nojekyll
```

## Question data format

Each `data/books/<id>.json` is an array of chapters:

```json
[
  {
    "n": 1,
    "title": "Chapter title",
    "theme": "Unit 2 · Unit name",
    "qs": [
      {
        "q": "Consider the following statements:\n1. ...\n2. ...\nWhich of the statements given above is/are correct?",
        "o": ["1 only", "2 only", "Both 1 and 2", "Neither 1 nor 2"],
        "a": 0,
        "e": "Explanation: why the answer is right and the others wrong.",
        "t": "One-line memory trick (may be empty)"
      }
    ]
  }
]
```

- `n` is the chapter number and `title` its name.
- `theme` groups chapters: the text before the first ` · ` is the group (`Unit 2`, or `Appendices`) and
  the rest is the unit's name.
- `q` is the question; `\n` starts a new line (numbered statements and pairs are indented).
- `o` holds the options, `a` is the index of the correct one (0 = A), `e` the explanation, `t` the trick.
- Saved progress refers to questions as `<chapter n>-<position>`, so keep the order of existing
  questions stable when you add new ones (append at the end of a chapter).

## Adding a book

1. Add `data/books/<id>.json` in the format above (`<id>` is lower case letters, digits and hyphens).
2. Add an entry to `data/books.json` with `id`, `title`, `short`, `subject`, `exam`, `source`, `note`,
   `chapters` and `questions`. The library page and the app pick it up automatically.
   Optional `unitWord` (default `Unit`) names the groups in the chapter `theme` strings, e.g. `Part`.
