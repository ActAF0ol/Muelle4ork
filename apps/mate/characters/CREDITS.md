# Companion characters

The 3D characters that ship with Muelle are VRM models made by their creators
and published on VRoid Hub. They are included under each model's own terms.
They are not covered by Muelle's MIT license. Muelle shows them under names of
its own (Lizzy, Chloe and Ashley); the models and their creators are named below.

| Character (shown as) | Creator | Model page | Terms |
|---|---|---|---|
| Lizzy (model "Cute Girl") | Mijuuri | https://hub.vroid.com/en/characters/6361440505033342561/models/8330639398849826207 | Credit the creator; changes and sharing the file allowed |
| Chloe (model "インナーカラー可愛いよね") | C | https://hub.vroid.com/en/characters/4596826882633714156/models/3630542777305053449 | Changes and sharing the file allowed; no credit needed (credited anyway) |
| Ashley (model "Plu v2.0") | Plu | https://hub.vroid.com/en/characters/1416176228034151785/models/4797271034321882642 | Included, with its textures resized, by the creator's permission |

Kuro, the black cat, is drawn in code by Muelle and is covered by its MIT
license.

To keep the installer small, textures larger than 1024 pixels are stored at
1024 pixels (thumbnails at 512). That is the size Muelle shows them at: it
scales larger textures down when it loads a character, so they look the same.
Nothing else is changed: the shapes, materials, bones, expressions and hair
physics are as their creators made them. `scripts/shrink-vrm.py` does the
resizing.

Characters you add yourself are never changed on disk; their large textures
are scaled down in memory while they are shown.

The installer puts these files in the `companions` folder beside Muelle's
programs, and Settings → Companions → Credits names each creator.
