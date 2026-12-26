# Shared file name cases

`cases.json` is the shared conformance suite for the file name convention
([`docs/download-naming.md`](../../docs/download-naming.md)). It is data, not
code: it has no build step and nothing imports it at runtime.

Two implementations must build the same name from the same facts:

- `backend/src/lib/downloadNaming.ts` names every file that leaves LiTT.
- `frontend/src/app/lib/downloadNaming.ts` builds the example shown in
  Settings > File names.

They are duplicated for the reason `packages/pdf-text-order` gives: the backend
builds with plain `tsc`, so the two applications share types but no runtime
code. Both suites assert against `cases.json`, so changing one implementation
without the other fails CI.

When changing how a name is built:

1. Update both implementations together.
2. Add or change a case here.
3. Run `npm test --prefix backend -- src/lib/downloadNaming.test.ts` and
   `npm test --prefix frontend -- src/app/lib/downloadNaming.test.ts`.

Each case is `{ name, naming, facts, expected }`. `naming` is the saved value
(`null` for the included convention) and `facts` is what is known about the
version that leaves.
