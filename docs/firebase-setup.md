# Firebase setup (Wow Miam)

Project: `wowmiam-2fa59`. Everything below is done once, in the browser. Goal: photo sync on the
Blaze plan while never paying anything — strict rules, a 1 budget, and a kill switch that detaches
billing at 0.50.

## 1. Firestore rules (recipes, shared books)

Firestore Database → **Rules** → paste [`app/firestore.rules`](../app/firestore.rules) → **Publish**.
Re-publish whenever that file changes: the app can't share books until the published rules match it.
They are tested in [`cloud/tests`](../cloud/tests/README.md) (`npm test`, Firestore emulator).

How the data is laid out:

- `books/{bookId}`: name, colour, owner. Under it `recipes`, `folders`, `members/{uid}` (rank:
  `chef`, `sous` or `commis`) and `invites/{code}` (the brigade's list of open invitations).
- `invites/{code}`: the invitation itself, readable by anyone signed in who knows the code, usable
  once, for 7 days. Joining marks it used in the same write that adds the member, so a code can't be
  reused or turned into a higher rank.
- `users/{uid}/books`: the books on someone's shelf. `users/{uid}/recipes|folders` is the sync from
  before books, copied into the personal book on first sign-in and left in place as a backup.

## 2. Blaze plan + Storage (photos)

1. Firebase console → bottom-left **Spark** → **Upgrade** → Blaze → link a card / billing account.
2. **Storage** → **Get started** → production mode → **No-cost locations** (« Emplacements sans frais ») →
   `us-central1`. The free 5 GB only applies to `us-central1`, `us-east1` and `us-west1`; any other
   location is billed from the first byte. (Firestore can stay in Europe, they're independent.)
3. Storage → **Rules** → paste [`app/storage.rules`](../app/storage.rules) → **Publish**.
   Only the owner can read/write their photos, uploads must be images under 1 MB.

## 3. Budget alert at 1

console.cloud.google.com → **Billing** → **Budgets & alerts** → **Create budget**:

- Name `wowmiam-1`, scope: project `wowmiam-2fa59`, all services.
- Amount: **Specified amount = 1** (your account's currency).
- Thresholds: 50 %, 90 %, 100 % of **actual** spend → emails to you.
- Tick **Connect a Pub/Sub topic to this budget** → **Create a topic** → name `budget-kill-switch` → Save.

## 4. Kill switch (detaches billing at 0.50)

Code: [`cloud/budget-kill-switch/`](../cloud/budget-kill-switch/) (`main.py`, `requirements.txt`).

1. console.cloud.google.com → **APIs & Services** → enable **Cloud Billing API**.
2. **Cloud Run** → **Write a function** (Cloud Run functions):
   - Service name `budget-kill-switch`, region `europe-west1`, runtime **Python 3.12**.
   - Trigger: **Add trigger → Pub/Sub trigger** → topic `budget-kill-switch` (accept the prompts to enable Eventarc / Pub/Sub APIs).
   - Authentication: require authentication (the trigger handles it).
   - Create, then in the inline editor replace `main.py` and `requirements.txt` with the repo files,
     set **Function entry point** to `stop_billing`, **Save and redeploy**.
   - Optional env vars: `KILL_AT` (default `0.5`), `PROJECT_ID` (default `wowmiam-2fa59`).
3. Give the function the right to detach billing. Its service account is shown on the function's
   **Security** tab (usually `<project-number>-compute@developer.gserviceaccount.com`):
   - **Billing** → **Account management** → **Add principal** → that service account → role **Billing Account Administrator**.
   - **IAM & Admin → IAM** (project `wowmiam-2fa59`) → **Grant access** → same account → role **Project Billing Manager**.
4. Test the wiring without killing anything: **Pub/Sub** → topic `budget-kill-switch` → **Messages** →
   **Publish message** with body `{"costAmount": 0.01, "budgetAmount": 1, "currencyCode": "EUR"}`.
   The function's **Logs** should say `Spend 0.01 EUR is under 0.50: nothing to do.`

If it ever fires: photos and sync stop (Storage needs billing), Firestore drops back to the free
Spark quotas, nothing is charged further. Check the budget emails, then re-attach billing from
Firebase → Usage and billing. Re-attach within a few days so Storage keeps the photos.

## 5. Recipe reader (photo → recipe)

The `recipe` Cloud Function ([`cloud/functions`](../cloud/functions)) reads recipe photos with
Mistral (OCR, then structuring) so the Mistral key never ships in the app. It needs Blaze (step 2).
Signed-in users only, 60 calls a day each (counted in Firestore `usage/{uid}`), 3 instances at most.

From the repo root, once:

```sh
npm i -g firebase-tools
firebase login
firebase functions:secrets:set MISTRAL_API_KEY      # paste the key at the prompt, never in a file
cd cloud/functions && python3.12 -m venv venv && venv/bin/pip install -r requirements.txt && cd ../..
firebase deploy --only functions                    # add ,firestore:rules to publish app/firestore.rules too
firebase functions:artifacts:setpolicy              # delete old build images: stays inside the free storage
```

Redeploy after any change in `cloud/functions`. Until the function is deployed, the app answers
« La lecture de photos n’est pas encore installée sur le serveur. »

Checks: `venv/bin/pip install -r requirements-dev.txt && venv/bin/pytest && venv/bin/mypy .`
(`tests/live_check.py` calls the real Mistral API).

## 6. Recipes from Saver (webhook → recipe)

The `saver` Cloud Function receives the webhooks of [Saver](https://web.saverapp.net): a recipe saved
there lands in the person's personal book, in the folder « Vu en ligne ». It deploys with the other
one (step 5), and needs no key and no change to the rules.

To link an account: in the app, account sheet → « Recevoir mes recettes de Saver », which gives the
address to paste in a new Saver webhook (type: recipe; events: added and edited), then takes the
secret Saver shows. Saver's "send a test" button then turns the screen to « Saver est connecté ».

- The secret is in `users/{uid}/connections/saver`, which only that person can read.
- Each recipe is received once (`connections/saver/received`): edited, moved or deleted in the app,
  it is never put back.

Its tests need the Firestore emulator, and are skipped without it. From `cloud/tests`:

```sh
npx firebase emulators:exec --only firestore --project wowmiam-test 'cd ../functions && venv/bin/pytest'
```
