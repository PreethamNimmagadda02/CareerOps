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

## See also

- [Storage overview](./overview.md)
- [CLI reference](../operations/cli.md)
