# Deliverables: Homeworks and Exams Handed In as Text, Links or Photos

A **deliverable** is a homework or an exam the student hands in on its own page: answers given on the platform (written ones and, mixed with them, multiple choice questions taken from the question bank), a link to a repository on GitLab or GitHub, a link to a document, or photos of work done by hand, which the platform stores in the teacher's Google Drive. The teacher creates it, opens it for a course, and reviews each submission with a score and a comment; the student writes until the close and sees the review when it exists. Grading is **on demand**: the teacher reads the submissions on the platform, or exports them with a script, grades them with the AI in a session, and the scores go back with another script (automating this is a pending task in ClickUp, "Entregas: automatizar la corrección"). Spanish: *Entrega*, *Deber de entrega*, *Lección de entrega*.

## Roles and kinds

- **Role**: where a deliverable is listed and graded. `homework` sits with the specific homeworks (`/teacher/homeworks`, the course page's Homeworks card and `/course/<course>/homeworks`, the "Deliverable homeworks" section of the student's history and of the teacher's student page); `exam` sits with the exams (`/teacher/exam`, the course page's Exams card and `/course/<course>/exams`, the "Deliverable exams" sections). Both behave the same; the role only decides where it shows and how the teacher counts it.
- **Kind**: what the student hands in. `text`: one or more questions answered on the platform, of two types by what the student does: a **written** one is answered in a field that refuses pasting and dropping and records how it was typed, with an optional character limit; a **multiple choice** one is a question of the bank, answered by picking one option ([Multiple choice questions](#multiple-choice-questions)). `repo`: a link to a repository or a branch on gitlab.com or github.com (since class 10 the course work lives in branches of the shared `PF_HS2` repository, so a branch link is the normal case). `docLink`: any https link, meant for a file the student uploaded to the course's Google Drive folder. `photos`: photos of work done by hand, uploaded on the deliverable's page ([Photo deliverables](#photo-deliverables)).

## What the teacher and the student see

1. The teacher presses **New deliverable homework** or **New deliverable exam** in the matching list. The role is the list's and is not a field of the form; it asks for the title, the course and the kind, the **students** it is for (everyone enrolled in the course, the default, or a tick per enrolled student, found by name or email; see [courses.md](courses.md)), an optional link to the guide (a PDF in Drive), optional instructions shown above the form, which may hold images ([Images in the instructions](#images-in-the-instructions)), the questions (text kind), written ones typed in the form and multiple choice ones picked from the bank, each with its **points** (1 by default, halves allowed; the total they add up to is shown under them and is the deliverable's maximum), the maximum score for the link and photo kinds, which have nothing to add up, the rubric and the reference text of a photo deliverable, and, for an exam, the minutes it stays open; for a homework, the date and time it closes. **Save draft** keeps it unseen by students.
2. **Open** publishes it to the students it is for. An exam closes `durationMinutes` after that moment; a homework closes at the chosen date and time. While it is open the teacher can **change the close**, **close now**, still change who it is for (to add someone late, for instance), or **delete** it, with everything the students saved (a test deliverable, for instance).
3. While it is open the student finds it as an entry of the course page's Homeworks or Exams card (once over, on `/course/<course>/homeworks` or in the course's exams list, and in the history) and opens `/course/<course>/deliverable/<id>`: the title, the instructions, a button to the guide, the time left and the form. Text answers are kept in the browser and **saved by themselves every minute** while they change, and with the **Save** button; a link is saved when it is valid. The page says when the last save happened and warns before leaving with unsaved changes.
4. At the close the fields lock. Whatever was saved last is the submission. A save that reaches the server after the close and its one-minute grace (`SAVE_GRACE_MS`, the same as the exams' `SUBMIT_GRACE_MS`) is accepted and shown as **late** by that many seconds, to the student and to the teacher, exactly like an exam submission.
5. The teacher's page lists one row per student the deliverable is for (every member of the course, or the ones ticked), with "Nothing saved" for whoever has not saved, and for each submission its save time, lateness, score and, for text, a `check` mark when the typing signals show pasting, dropping or jumps. A row with a submission opens it as saved, its typing signals and the review form: for text, a score out of the question's points and an optional remark under each answer (a multiple choice one arrives already scored from the key), the total they add up to and a general comment; for a link, one score and a comment. The student sees the total on the course card and in the history, and on the deliverable's page the score and remark under each answer plus the total and the general comment, as soon as they are saved.

## Typing signals (text kind)

Pasting and dropping are refused by the fields, which is friction and not security: anyone can type a copied text, have a tool type it, or inject it through the developer tools. The teacher said that retyping is acceptable (it means the student read the text) and that what must not happen is plain copy and paste, so what is recorded is how the text got there (`src/components/deliverable/typingSignals.ts`):

- **Paste attempts** and **drop attempts**: each refused event.
- **Jumps**: an input event that adds `JUMP_CHARS` (20) or more characters at once, with the moment and the question. Injected text and bots that type by blocks show here; autocorrect rarely reaches the threshold.
- **Peak speed**: the fastest ten-second window, in characters per minute. Auto-typers show an inhuman, flat speed.
- **Timeline**: every `SAMPLE_INTERVAL_MS` (10 s) while the page is visible, the total characters so far, up to `MAX_SAMPLES` (2000). The teacher's page draws it, with the jumps as red dots: a human curve has pauses and a slope; a pasted text is a step.
- **Focus losses**, **time typing** (ten-second windows with a keystroke) and **time on the page** since the first keystroke, over every visit.

None of it is a verdict. The page tells students it records "advanced typing telemetry" and that attempts are reported, which is the deterrent the teacher asked for; what the teacher does with a flagged submission is up to them. The form only exists with JavaScript (the app is loaded with `ssr: false` and writes through the Firebase SDK), so turning it off shows the notice and sends nothing; the signals travel with every save, so a reload or a second visit carries on the same record (the draft kept in `localStorage`, `deliverableStorage.ts`, holds them too).

## Multiple choice questions

A text deliverable may mix written questions with multiple choice ones. A multiple choice question is never written in the deliverable: it is **a question of the bank** ([practice.md](practice.md)), of the practice bank or of the exam-only one.

- **Adding them.** **Add multiple choice question**, under the questions of the form, opens a dialog with the bank as the exams' own picker shows it (filters, search, ticks; the questions the deliverable already has are left out). The first row of the list, **Create new question**, opens a second dialog with the bank's form: saving writes the question to the bank and leaves it ticked in the list. The deliverable keeps the bank question's id, its prompt as a copy, and its points.
- **Opening freezes them**, like an exam's paper and with the same function (`toPaperQuestion`, `src/data/exam/paper.ts`): for each one, a random correct answer and three random wrong ones are drawn from the bank as it is then, the same four for every student, and their texts are copied into the deliverable. Editing or retiring the bank question afterwards changes nothing in an opened deliverable. A question that is no longer active in the bank stops the opening, with a message that names it.
- **The key lives apart**, in `deliverables/{id}/private/answerKey`, written in the same batch that opens the deliverable: every student the deliverable is for reads the deliverable document, so it never says which option is correct. Teachers read and write the key from the browser; there is no API route here, unlike the exams, so the key is kept from students by the rules alone.
- **The student picks one option**, saved with the written answers (`choices` in the submission) under the same autosave and the same close. Each student sees the options in their own order, derived from their uid and the question (`optionsOrderedFor`): different between neighbours, and reproducible, so the teacher's review shows the order that student saw.
- **Practice is not paused.** A question of the practice bank can be looked up in practice while the deliverable runs. The teacher accepted that on 29/11/2026; a question that must not be found goes in the exam-only bank.
- **Grading happens in the teacher's browser, with the review.** In a submission's review the score of each multiple choice question starts at what the key gives it, every point for the correct option and none otherwise (`choiceScore`), and the teacher may change it; it is stored with **Save review** like any other score, so nothing is graded until the teacher reviews. The export script fills the same score in `reviews.json`.
- **The student sees the correct option once the deliverable is over and their review exists.** The rules release the key under exactly those two conditions, so reviewing one student early gives nothing away to those still answering; moving the close forward again locks it back.

## Images in the instructions

The instructions are plain text, shown with their line breaks, except for one thing: a line that holds nothing but `![description](https://…)` is drawn as that image, with the description as its alternative text. Nothing else of Markdown is read. Only `https` addresses count; any other line stays text.

- **Add image**, under the field, picks a file, uploads it and adds its line at the end of the text; the teacher moves the line to move the image, and the form shows the text as a student will read it. PNG, JPG, WebP, AVIF, GIF or SVG, up to 4 MB (`IMAGE_MAX_BYTES`: Vercel refuses a function body over 4.5 MB).
- The file goes to `POST /api/deliverable/image`, which only a teacher may call (it checks the Firebase ID token and the `teachers` document, like the exam routes) and which stores it in the project's **Vercel Blob** store, public, under `deliverables/` with a random suffix: the address cannot be guessed, but whoever has it sees the image, so an image is as private as a link.
- **Images are optimized once, when they are uploaded**, and never when they are shown. A raster image is scaled down to 1600 px of width at most (`IMAGE_MAX_WIDTH`) and stored as WebP at quality 80 with the SDK's `putImage()`, which bills one image transformation per upload; an SVG or a GIF is stored as it is. The page shows the stored file with a plain `<img>` and not with `next/image`, which would run Vercel's Image Optimization on the first view of every size and spend the plan's monthly transformations. A narrower image keeps its own width: the optimizer does not enlarge (checked on 29/11/2026: a 2400 px PNG of 1.5 MB came out as a 1600 px WebP of 20 KB, and a 300 px one stayed at 300 px).
- `create-deliverable.js` does the same for a line whose address is a local file, relative to the JSON: it uploads the file and stores the line with the address it got.
- Nothing deletes an image: removing its line, or deleting the deliverable, leaves the file in the store. They are small; clean the store from the Vercel dashboard if it ever matters.

## Photo deliverables

For work done by hand: the student photographs each page and uploads the photos on the deliverable's page, the platform stores them in the teacher's Google Drive ([Setup](#setup-once), step 5), and the teacher reviews them beside what the AI read in each photo and the score it proposes.

- **The grading guide.** The form of a photo deliverable asks for a **rubric** (the criteria and what each one is worth, in the teacher's words) and an optional **reference text** (what a full submission says: the text the students had to copy by hand, for instance). Both live in `deliverables/{id}/private/gradingGuide` and never reach a student, not even once the deliverable is over: of what `private` holds, the rules release only the answer key. A deliverable that is already opened shows the guide folded under **Rubric and reference text**, where it can still be corrected.
- **The photos belong to the server.** `photos[]` and `driveFolderId` of a submission are written by the upload route alone; the rules refuse a student's write that adds or changes them, so nobody lists a file that the route did not store.
- **A proposal is not a grade.** `deliverables/{id}/proposals/{uid}` holds what the AI read and proposes for one student. Only teachers read it, and nothing of it reaches the student: the student sees the review, which exists only once the teacher saves it.
- **Deleting** a photo deliverable removes its submissions, reviews, proposals and guide from Firestore. The files stay in the Drive folder: the platform never deletes a file there.

## How it is wired

| Piece | Files | Role |
|---|---|---|
| Model | `src/data/deliverable/types.ts` | Types, collection names, grace, autosave and signal constants, lateness and URL validation; no Firebase types |
| Browser data | `src/components/deliverable/deliverables.ts` | Firestore reads and writes: deliverables, submissions, reviews |
| Draft in the browser | `src/components/deliverable/deliverableStorage.ts` | `localStorage` record of what is not confirmed saved |
| Typing signals | `src/components/deliverable/typingSignals.ts`, `TypingSignalsView.tsx` | The recorder hook and the teacher's view with the timeline |
| Multiple choice | `src/data/deliverable/choice.ts`, `ChoiceOptionList.tsx`, `BankQuestionDialog.tsx`, `src/components/practice/QuestionPicker.tsx`, `QuestionEditor.tsx` | Freezing a bank question, the order of its options per student and what a pick is worth; the options as the student picks them and as a review reads them; the bank dialog over the exams' picker and the bank's question form |
| Images | `src/data/deliverable/image.ts`, `src/pages/api/deliverable/image.ts`, `src/lib/apiAuth.ts`, `imageUpload.ts`, `ImageUploadButton.tsx`, `TextWithImages.tsx` | The image line and the limits; the upload route and who may call it; the browser's upload, the form's button and the text drawn with its images |
| Drive | `src/lib/drive.ts`, `deliverables/scripts/drive.js`, `drive-auth.js` | The teacher's Google Drive as the store of the files students hand in: the calls the routes make, the same calls for the scripts, and the one-time authorization ([Setup](#setup-once), step 5) |
| Teacher | `DeliverableManager.tsx` | Draft form, opened view with the submissions table, one submission with its review form |
| Grading guide | `GradingGuideEditor.tsx` | The rubric and the reference text of a photo deliverable: two fields of the draft form, and a folded form of their own once it is opened |
| Teacher lists | `DeliverableSection.tsx` | The "Deliverable homeworks" / "Deliverable exams" section with its New button, under the multiple option list of `HomeworkManager` and `ExamManager` |
| Student | `DeliverableApp.tsx` | The deliverable's page: form, autosave, close, late note, review; enrolled students only |
| Course page | `DeliverableEntry.tsx` | One deliverable as the student sees it (close, saved state, score, Open): an entry of the course page's Homeworks or Exams card while it runs (`src/components/course/entries.tsx`, [courses.md](courses.md)) |
| Exams and homeworks lists | `src/components/exam/ExamList.tsx`, `src/components/practice/HomeworkList.tsx` | Each adds the opened deliverables of its role as rows (`course/ItemList.tsx`) after the multiple option ones |
| History and review | `StudentDeliverables.tsx`, `src/components/exam/StudentExams.tsx`, `StudentHistory.tsx`, `StudentReview.tsx` | The five sections of the student's history and of the teacher's student page: daily practice, multiple option exams, multiple option specific homeworks, deliverable exams, deliverable homeworks |
| Routes | `src/pages/course/[curso]/deliverable/[deliverableId].tsx`, `teacher/deliverable/[deliverableId]/index.tsx`, `[uid].tsx` | `next/dynamic` + `ssr: false`; the student page carries the `<noscript>` notice |
| Scripts | `deliverables/scripts/export-submissions.js`, `import-reviews.js`, `create-deliverable.js` | On-demand grading, below, and a draft created from a JSON |
| Rules | `firebase/firestore.rules` | Who reads and writes what |
| Texts | `src/i18n/pages/deliverable.ts` | UI strings in both languages |

Routes come from `src/data/learn.ts`: `deliverablePath(course, id)`, `teacherDeliverablePath(id)`, `teacherDeliverableNewPath(role)` (`/teacher/deliverable/new?role=exam`) and `teacherSubmissionPath(id, uid)`. There is no list page under `/teacher/deliverable`: the lists are the homework and exam pages.

## Firestore data model

```
deliverables/{id}
  title, courseSlug, role 'homework' | 'exam', kind 'text' | 'repo' | 'docLink' | 'photos'
  guideUrl, instructions, maxScore
  questions[]: { id, type 'written', text, maxChars | null, points }
               { id, type 'choice', bankQuestionId, prompt { en, es }, options[{ id, text { en, es } }], points }
    (a question without `type` is a written one; `options` is empty until the deliverable is opened;
    maxScore, for text: the sum of the points, recomputed on every save and when read; a question
    saved before points existed counts 1, or an even share of maxScore when none of them has points)
  assignedUids[], forEveryone   who it is for: every member of the course when the list is empty;
                                forEveryone is stored beside the list so a query can ask for it
  durationMinutes            exam role: Open sets closesAt this far ahead
  deadline                   homework role: the close Open will set (Timestamp or null)
  status 'draft' | 'opened', createdAt, openedAt, closesAt

deliverables/{id}/private/answerKey
  correctOptionIds { questionId: optionId }   only when the deliverable has choice questions; written on Open

deliverables/{id}/private/gradingGuide
  rubric, referenceText      photo deliverables only; written with the draft, on Open and from the opened page

deliverables/{id}/submissions/{uid}
  displayName, email, answers { questionId: text }, choices { questionId: optionId }, url, typing { … } | null
  photos[]: { id, name, sizeBytes, uploadedAtMs }   photo deliverables only; `id` is the file's id in Drive
  driveFolderId              the student's folder in the teacher's Drive; both written by the upload route alone
  firstSavedAt, savedAt      both the server's clock; savedAt decides lateness

deliverables/{id}/reviews/{uid}
  score | null, maxScore, comment, scores { questionId: number | null }, comments { questionId: string },
  reviewedAt, reviewedBy (teacher uid, or the script's --by)
    (text: `score` is the sum of the `scores` given, null until one is; link: `scores` and `comments` are empty)
```

Rules in short: teachers read and write every deliverable from the browser (opening and closing are plain writes, so the close is the teacher's clock; the only API routes are the uploads). A student reads only the opened deliverables of a course they are enrolled in that are for them (`forEveryone`, or their uid in `assignedUids`), only their own submission and review, and the answer key only once the deliverable is over and their review exists (`canSeeAnswerKey`); teachers read and write the key. The grading guide and the proposals are for teachers alone, and a student's write to their submission must leave `photos` and `driveFolderId` as they are. Because a list query must prove the rule, `subscribeStudentDeliverables` runs two queries per course, `status == 'opened' && courseSlug == X && forEveryone == true` and the same with `assignedUids array-contains uid`, and merges them (`subscribeAssignedTo`, shared with exams and homeworks; see [courses.md](courses.md)); if Firestore ever asks for a composite index for one of them, the error in the console carries the link to create it. A student may create or update their submission while the deliverable is opened and is for them, and the rules demand `savedAt == request.time` (the `serverTimestamp()` sentinel) and an unchanged `firstSavedAt`: a device clock set back cannot hide a late save. Reviews are written by teachers only. A submission is deleted by a teacher alone, and the browser does so only along with its deliverable: `deleteDeliverable` removes the submissions, the reviews, whatever `private` holds and, for a photo deliverable, the proposals, in one batch and, once the server accepted that, the document, so nothing is left behind in Firestore. The order matters: the SDK applies every write locally before the server answers, so deleting the document first would make it vanish from every list and come back if the rules refused the rest. With rules older than this one published, the deletion is refused and the page says to publish `firebase/firestore.rules`.

Known limits: a student who has the page open when a draft is opened does not see it appear (the rules refused the listener while it was a draft); a reload does. The countdown runs on the device clock; the rules, not the page, decide what counts as late.

## Grading on demand

Reading and grading on the platform is enough for a short deliverable. For a longer one, or to grade with the AI in a session:

1. `node deliverables/scripts/export-submissions.js <id> [--out <folder>] [--clone]` writes `entrega.md` (the deliverable, each question with its points), one `<student>.md` per submission (answers, with the options of each multiple choice question, the one picked and the correct one, or link; save time, lateness, typing signals) and `reviews.json`, a template with one object per student: for text, an `answers` list with the question, its points and a `score` and `comment` to fill per question, plus a general `comment`; for a link, `score` and `comment`. Reviews already saved come filled in, and a multiple choice question nobody reviewed comes with the score the key gives it. `entrega.md` lists the options of each multiple choice question with the correct one marked: keep the folder away from students. The default folder is `deliverables/exports/<date>_<title>/`, ignored by git because it holds student work; for the course's records pass `--out` with a folder outside the repo, such as `Estudiantes/<period>/Actividades/<deliverable>/`. With `--clone` on a `repo` deliverable, every link is cloned (branch links included, with `GIT_LFS_SKIP_SMUDGE=1`) into `repos/<student>/`, and `<student>.commits.md` holds the whole log with stats and, per commit, the diff of the text files (`.wwu`, `.ini`, `.md`…): what "did they follow the guide commit by commit" is answered from.
2. Grade: fill the scores and comments in `reviews.json`, with the rubric of the teacher's guide at hand. `deliverables/scripts/scoring.js` holds the points rule the two scripts share with the browser.
3. `node deliverables/scripts/import-reviews.js <id> <folder>/reviews.json --by <teacher uid> [--dry-run]` writes the reviews; for text the total is the sum of the question scores given. Objects with nothing filled in are skipped; a score above its question's points, or above the maximum for a link, stops the import. `--dry-run` only prints.

A deliverable with many questions need not be typed in the form: `node deliverables/scripts/create-deliverable.js <file.json> [--dry-run]` creates it as a draft from a JSON with the form's fields (the script's header lists them, with their defaults; a question given as `{ "bankQuestionId": … }` is a multiple choice one, taken from either bank), prints its id and its teacher page, where it is opened like any other.

The three scripts use the service account of `.env.local` (`FIREBASE_SERVICE_ACCOUNT`, see [exam.md](exam.md)), so they bypass the rules: check the JSON before importing or creating.

## Setup (once)

1. Firestore → Rules: paste `firebase/firestore.rules` and publish. Until then the teacher's lists show "could not be loaded" for the deliverable sections and the course page simply shows no deliverable cards. The rules that name `private/answerKey` must be published before a deliverable with multiple choice questions is opened: with older rules the opening is refused, and the page says to publish them. Written-only deliverables do not touch that path. A photo deliverable needs the rules that name `proposals` and that keep `photos` for the server: with older rules published, deleting one is refused, and a student could write their own list of photos.
2. Push with `[deploy]`: the new routes only exist on a deployment that includes them.
3. Images: in the Vercel dashboard, in the project's **Blobs** section, create a Blob store with **public** access. Creating it connects it to the project's Production and Preview environments by OIDC and adds `BLOB_STORE_ID` to them; `putImage()` takes no read-write token, so none is needed. Redeploy afterwards. Without the store the button answers that image storage is not set up.
4. Images from this computer (`npm run dev`, `create-deliverable.js`): connect the store to the **Development** environment too, in the store's **Projects** tab; until then the SDK answers `OIDC is enabled for this project, but not for the "development" environment`. Then `vercel login` and `vercel link --yes --project diablohumastudio-learn`, which creates `.vercel/` (ignored by Git) with the project's ids and writes `VERCEL_OIDC_TOKEN` into `.env.local`, keeping what was there; it also adds a line `.env*` to `.gitignore`, to be discarded because `.env*.local` is already ignored. `BLOB_STORE_ID` goes into `.env.local` by hand: `vercel blob list-stores` shows it, and it is an identifier, not a secret. The token lasts 12 hours and the SDK renews it with the CLI's session.
5. Google Drive, for the files students hand in: the platform writes to the teacher's Drive **as the teacher**, because a service account has no storage of its own in My Drive.
   - In Google Cloud, signed in with the account that owns the Drive: create a **new** project (not the Firebase one, whose consent screen may serve the students' sign-in), enable **Google Drive API**, set up **Google Auth Platform** with **Audience: Internal** and create a client of type **Desktop app**. Internal needs a Google Workspace account, and with it the permission does not expire; an External app left in Testing loses it after seven days.
   - Put the client's id and secret in `.env.local` as `GOOGLE_DRIVE_CLIENT_ID` and `GOOGLE_DRIVE_CLIENT_SECRET` and run `node deliverables/scripts/drive-auth.js`. It opens Google's consent in the browser, creates the root folder in My Drive, checks that a file can be created, read and trashed there, and writes `GOOGLE_DRIVE_REFRESH_TOKEN` and `GOOGLE_DRIVE_ROOT_FOLDER_ID` into `.env.local` without printing them, keeping what was there.
   - The permission is the `drive.file` scope: the platform sees and changes only what it created itself. That is why the script makes the root folder, and why a folder made by hand cannot take its place. The folder can be renamed or moved inside the Drive; its id stays.
   - Copy the four `GOOGLE_DRIVE_*` variables to the Vercel project and redeploy.
   - `node deliverables/scripts/drive-auth.js --check` says whether the stored permission still works. Running the script again asks for a new permission and keeps the folder it finds in `.env.local`.

## Verifying changes

- `npx tsc --noEmit` for any edit; `npm run build` when routes change.
- Teacher: `http://localhost:3000/teacher/homeworks` → New deliverable homework, text kind with two questions and a close later today, Save draft, Open. A second one for two ticked students only: a third, enrolled student must not see its card, and the teacher's table must list the two with "Nothing saved". `http://localhost:3000/teacher/exam` → New deliverable exam, repo kind, a few minutes, Open: it must appear under `/course/wwise-unreal/exams` for a student.
- Student (another account, another browser): `http://localhost:3000/course/wwise-unreal` shows the cards; open the text one, try to paste (refused, counted), type, wait a minute (saved by itself), reload (the draft and the signals survive), change the close from the teacher's page to now: the fields lock within seconds, and a save made after the grace shows as late on both sides. The repo one must refuse a bitbucket.org link and accept a GitLab branch link.
- Teacher: the submissions table, a submission with its signals and timeline, Save review; the student sees the score on the card, on the page and in `http://localhost:3000/course/wwise-unreal/history`, whose five sections must also show the multiple option exams and homeworks. `http://localhost:3000/teacher/student/<uid>` has the same five sections.
- Mixed: in a draft, **Add multiple choice question**: tick two questions of the bank and add them; open the dialog again, **Create new question**, save it and check it comes back ticked. Give them points, Save draft, reload (they must still be there, with their prompts), Open. As a student: the options appear in an order that differs from another student's, a pick survives a reload and is saved with the text, and after the close the options lock without saying which is correct. As the teacher: the submission shows the student's order with their pick and the correct option, and the score of each multiple choice question already filled in; Save review. The student then sees the score of each question and the correct option marked. Before the review is saved, or with the close moved to the future, the student's page must not mark it.
- Images: in a draft, **Add image** with a PNG wider than 1600 px and with an SVG: each adds its line, the form shows them, and after Open the student's page shows them above the questions. The PNG's address must end in `.webp`. A file over 4 MB and a PDF must be refused with their own messages.
- Scripts: `node deliverables/scripts/export-submissions.js <id>` then `node deliverables/scripts/import-reviews.js <id> deliverables/exports/<folder>/reviews.json --by <uid> --dry-run`.
