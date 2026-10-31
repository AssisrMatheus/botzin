# odinlite wire vectors

`odinlite.json` contains hexadecimal MessagePack output from `msgpackTransformer.serialize` in
`../odinlite-game/packages/backend/src/msgpack.ts`. The reference ran in the odinlite repository using Bun;
`generate.txt` stubs only its unrelated localization and logging imports. Reproduce without changing that repository:

```sh
cd ../odinlite-game
bun --eval "$(cat ../botzin/packages/codec/fixtures/generate.txt)"
```

The values are specified below; ordering of object properties, map entries, and set members is significant for
encoding. Numbers are JavaScript numbers except where explicitly identified as bigint.

| Name            | Input                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------ |
| null            | null                                                                                             |
| primitives      | Object in order: `ok: true`, `text: "olá"`, `count: -33`, `fraction: 1.5`                        |
| bigint-zero     | bigint 0                                                                                         |
| bigint-large    | bigint 123456789012345678901234567890                                                            |
| bigint-negative | bigint -987654321098765432109876543210                                                           |
| empty-map       | Empty Map                                                                                        |
| empty-set       | Empty Set                                                                                        |
| empty-buffer    | Empty ArrayBuffer                                                                                |
| buffer          | ArrayBuffer with hex bytes `000180ff`                                                            |
| nested          | Map with entries `"items" → Set [bigint 1, "x"]`, then `7 → Map ["data" → ArrayBuffer hex 0908]` |
