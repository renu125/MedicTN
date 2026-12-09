# Deploying MedicTN (GitHub + Vercel + Neon)

## 1. Copy the files
1. Unzip, then copy everything INSIDE the `medictn` folder over your project folder, replacing files.
2. Do not delete your project folder first. Keep your `.env` and your `public/images` folder
   (`chat.js` uses `/images/*.jpg`, and those photos are not in this ZIP).
3. If your project has a `vercel.json`, check it before pushing. This project does not need one.

## 2. Environment variables
Vercel > medic-tn > Settings > Environment Variables. Select **Production**. No quotes.

| Name | Where the value comes from |
|---|---|
| GEMINI_API_KEY | Google AI Studio |
| MODEL_NAME | The Gemini model name in your local `.env` |
| QDRANT_URL | Qdrant Cloud cluster page |
| QDRANT_API_KEY | Qdrant Cloud |
| GOOGLE_CLIENT_ID | Google Cloud > Credentials > your Web OAuth client |
| SECRET_KEY | Run `python -c "import secrets; print(secrets.token_hex(32))"` once and keep it |
| DATABASE_URL | Neon > Connect (pooled), starts with `postgresql://`. The Neon integration may add it for you |

## 3. Google Cloud
Authorized JavaScript origins: add `https://medic-tn.vercel.app` (no `/` at the end).
Sign-in will not work on Vercel preview addresses unless you add them too.

## 4. Push
    git status          (make sure .env is NOT listed)
    git add -A
    git commit -m "Fix backend, Neon database and sign-in"
    git push

If you change a variable later, use Deployments > Redeploy.

## 5. Check
Open `https://medic-tn.vercel.app/api/health`. You want `"ok": true`.

| Shows | Meaning |
|---|---|
| a name under `missing` | add that variable, then redeploy |
| `database`: DATABASE_URL is missing... | wrong or missing address |
| `database`: OperationalError | Neon refused or timed out: copy a fresh address |
| `database`: ProgrammingError | send me the Vercel log line |
| `database`: ...ModuleNotFoundError | the new requirements.txt was not pushed |
| `qdrant_*`: empty, or an error for that collection | run the ingest commands below; if all three error, check QDRANT_URL and key |
| `gemini_*`: an error | check GEMINI_API_KEY and MODEL_NAME |

Ingest (on your computer, with `.env` filled in):

    python rag.py ingest data.json
    python rag.py ingest-info health_info.json
    python rag.py ingest-guide public/specialist_guide.json

Then sign in, ask a question, search hospitals, sign out and sign in again.

## Fixed
1. `requirements.txt` had no PostgreSQL driver (likely cause of the 500 crash). Now `psycopg[binary]`.
2. Neon addresses are converted to the psycopg 3 driver; idle connections are checked and recycled.
3. A bad or missing database setting no longer crashes the app, and Vercel never falls back to SQLite.
4. Tables are created on first use and retried after a failure.
5. A chatbot setup error no longer breaks sign-in.
6. Chat and search require sign-in even when the database is down (before, they opened to everyone).
7. Sign-in is refused on Vercel without a stable SECRET_KEY.
8. Logout clears the whole session and works even if the database is down.
9. Login page: shows a message instead of a blank Google button.
10. `index.html` received this time was only an outline; the full page you sent earlier is used.
11. Sign out button no longer shows when it should be hidden; hero photo restored in `style.css`.
12. Empty Gemini replies show a message; unusual request bodies no longer cause a crash.
13. Added `/api/health`, `.env.example`, `.python-version` (3.12).

## What was and was not tested
Tested with stand-ins for Flask-Login, SQLAlchemy, psycopg's engine, Google, Gemini and Qdrant
(they could not be installed): Python and JavaScript syntax, the app's routes and failure cases,
and a browser run of sign-in, chat, hospital search, nearby, sign-out and sign-in again.

NOT tested: installing requirements.txt, a real Neon database and table creation, real Google
sign-in, real Gemini and Qdrant calls, and the Vercel build. Step 5 checks most of these.

## Know this
- On screens narrower than about 1050px your design hides the Sign out button.
- `/api/health` is public (names and error types only). Remove it once everything works if you prefer.
