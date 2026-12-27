# Profiles and CVs

Each user's profile and CV live in Postgres, one JSON record per user in each of two tables.

| Table | Holds | Type | Read and written by |
|---|---|---|---|
| `UserProfile` | who they are and the jobs they want | `Profile` | `src/lib/profile-store.ts` |
| `UserCv` | the CV the app scores and tailors from | `CV` | `src/lib/cv-store.ts` |

Both have the same three columns: `userId` (the key), `data` (the record, as `jsonb`) and `updatedAt`. Deleting the `User` row deletes both.

They are JSON rather than columns because the app always reads and saves them a section at a time, and a new setting then needs no migration. The TypeScript types say what is in them.

## Reading and saving

```typescript
import { getProfile, patchProfile } from "./profile-store.js";

const profile = await getProfile(userId); // null when they have none yet
await patchProfile(userId, { target_roles: { primary: ["Data Engineer"] } });
```

- `getProfile` leaves out settings the app no longer asks for. `getStoredProfile` keeps them, for the data export.
- `patchProfile` and `patchCV` set the top-level fields given, each as a whole, and leave the others. They create the record when there is none.
- `putProfile` and `putCV` replace the whole record.
- Every save is one statement (`saveUserJson` in `src/lib/user-json.ts`), so two saves at the same moment don't lose each other's fields.
- A record can be up to 1 MB as text. A save past that fails with "This is too much to save."
- NUL characters are dropped and half an emoji becomes "�", because `jsonb` refuses both. PDFs contain them.

There is no fallback to local files: a user with no record has no profile.

## Commands

These work on the user in `CAREER_OPS_USER_EMAIL` or `CAREER_OPS_USER_ID`.

| Command | What it does |
|---|---|
| `npm run candidate:cv` | prints the CV as Markdown |
| `npm run candidate:profile` | prints the profile as YAML |
| `npm run candidate:seed` | saves `cv.md` and `config/profile.yml`, **replacing** what is there |
| `npm run candidate:seed:dry` | prints what `candidate:seed` would save |

Most people never need `candidate:seed`: the dashboard's Profile page and the résumé upload fill in the same records. `docker compose up` no longer runs it. It used to on every start, and replaced whatever had been changed on the dashboard since.

## Moving from DynamoDB

Profiles and CVs were in DynamoDB before. `npm run db:move-from-dynamodb` copies them. It only reads DynamoDB. A record is copied when Postgres has none or an older one, so running it again is safe, and it never replaces a later save.

Production is covered by "This Release" in [deploy/AWS_DEPLOY.md](../../deploy/AWS_DEPLOY.md). For a local copy:

1. Keep the old `DYNAMODB_*` lines in your `.env`, and check that the old container is running: `docker start dynamodb`.
2. Create the tables: `npm run db:migrate:deploy`.
3. See what there is to copy, then copy it:

   ```bash
   npm run db:move-from-dynamodb:dry
   npm run db:move-from-dynamodb
   ```

4. Open the dashboard and check your profile. Then remove the `DYNAMODB_*` lines from `.env`, and the old containers with `docker rm -f dynamodb dynamo-init`. Their data stays in the `dynamodb_data` volume until you delete that too.

It logs a line per table, and user ids where something needs a look:

- **"their account is gone"**: the user was deleted, so the record is left behind.
- **"from before the app had accounts"**: the single-user copy that the move to accounts kept. If you never ran `npm run db:migrate-multitenant`, this is your only copy: use `npm run candidate:seed` to load your files instead.
- **"could not be copied as they are"**: it exits with an error. Look at those records before you delete anything.

## See also

- [Storage overview](./overview.md)
- [CLI reference](../operations/cli.md)
