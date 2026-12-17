//! The companion's menu: what it offers and what each choice does. The
//! native popup itself is in `native`.
//!
//! Most of it is fixed (`MENU`). "Play together" is made each time the menu
//! opens (`together`): one submenu per other companion out, each with her
//! pick and the games that pair can play.

use crate::characters::{Kind, MAX_OUT};

/// What an item does.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Choice {
    /// A command for the companion that opened the menu (`Command` in
    /// `apps/mate/src/desktop.ts`).
    Tell(&'static str),
    /// Play with the companion whose index is `partner`: her pick of game,
    /// or `game` (one of `GAMES`).
    Play {
        partner: usize,
        game: Option<&'static str>,
    },
    /// Settings, open at the companions section.
    Settings,
    /// Turns companions off.
    PutAway,
}

impl Choice {
    /// The `Command` the front end gets for this choice, if it is one.
    pub fn command(self) -> Option<String> {
        match self {
            Self::Tell(command) => Some(command.to_owned()),
            Self::Play {
                partner,
                game: None,
            } => Some(format!("play:{partner}")),
            Self::Play {
                partner,
                game: Some(game),
            } => Some(format!("play:{partner}:{game}")),
            Self::Settings | Self::PutAway => None,
        }
    }
}

/// A label in English and in Spanish.
#[derive(Debug, PartialEq, Eq)]
pub struct Labels {
    pub english: &'static str,
    pub spanish: &'static str,
}

impl Labels {
    pub fn pick(&self, spanish: bool) -> &'static str {
        if spanish { self.spanish } else { self.english }
    }
}

/// One item, with its label in English and in Spanish.
#[derive(Debug, PartialEq, Eq)]
pub struct Item {
    pub choice: Choice,
    pub english: &'static str,
    pub spanish: &'static str,
}

/// A submenu and its entries.
#[derive(Debug, PartialEq, Eq)]
pub struct Submenu {
    pub english: &'static str,
    pub spanish: &'static str,
    pub entries: &'static [Entry],
}

#[derive(Debug, PartialEq, Eq)]
pub enum Entry {
    Item(Item),
    Separator,
    Submenu(Submenu),
    /// The "Play together" submenu, made when the menu opens (`together`).
    Together(Labels),
}

const fn tell(command: &'static str, english: &'static str, spanish: &'static str) -> Entry {
    Entry::Item(Item {
        choice: Choice::Tell(command),
        english,
        spanish,
    })
}

/// The dances, one by one or her pick (`DANCES` in `apps/mate/src/types.ts`).
const DANCE: &[Entry] = &[
    tell("dance", "Surprise me", "Sorpréndeme"),
    Entry::Separator,
    tell("dance:danceStep", "Two-step", "Dos pasos"),
    tell("dance:danceSpin", "Twirl", "Giro"),
    tell("dance:danceWave", "Wave", "Ola"),
    tell("dance:danceHop", "Bunny hop", "Saltos de conejo"),
    tell("dance:danceIdol", "Idol pop", "Idol pop"),
    tell("dance:danceRobot", "Robot", "Robot"),
];

/// The whole menu, in order.
pub const MENU: &[Entry] = &[
    tell("time", "Tell me the time", "Dime la hora"),
    tell("chat", "Tell me something", "Cuéntame algo"),
    Entry::Submenu(Submenu {
        english: "Dance",
        spanish: "Baila",
        entries: DANCE,
    }),
    Entry::Together(Labels {
        english: "Play together",
        spanish: "Jugar juntos",
    }),
    Entry::Separator,
    tell("nap", "Take a nap", "Echa una siesta"),
    tell("wake", "Wake up", "Despierta"),
    tell("tuck", "Tuck away", "Escóndete"),
    tell("return", "Come back", "Vuelve"),
    Entry::Separator,
    Entry::Item(Item {
        choice: Choice::Settings,
        english: "Companion settings…",
        spanish: "Ajustes de compañeros…",
    }),
    Entry::Item(Item {
        choice: Choice::PutAway,
        english: "Put companions away",
        spanish: "Guardar a los compañeros",
    }),
];

/// A step of `walk`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    /// An item and its command id.
    Item(usize, &'static Item),
    Separator,
    /// The entries that follow, up to its `Close`, are this submenu's.
    Open(&'static Submenu),
    Close(&'static Submenu),
    /// Where "Play together" goes.
    Together(&'static Labels),
}

/// Goes through the menu in order, numbering the items 1, 2, … across
/// submenus (never 0, which `TrackPopupMenuEx` returns for nothing chosen).
pub fn walk(visit: &mut impl FnMut(Step)) {
    fn entries(list: &'static [Entry], next: &mut usize, visit: &mut impl FnMut(Step)) {
        for entry in list {
            match entry {
                Entry::Item(item) => {
                    *next += 1;
                    visit(Step::Item(*next, item));
                }
                Entry::Separator => visit(Step::Separator),
                Entry::Submenu(submenu) => {
                    visit(Step::Open(submenu));
                    entries(submenu.entries, next, visit);
                    visit(Step::Close(submenu));
                }
                Entry::Together(labels) => visit(Step::Together(labels)),
            }
        }
    }
    entries(MENU, &mut 0, visit);
}

/// The choice a menu command id stands for.
pub fn choice(command: usize) -> Option<Choice> {
    if command >= PLAY_FIRST {
        return play_choice(command);
    }
    let mut found = None;
    walk(&mut |step| {
        if let Step::Item(id, item) = step
            && id == command
        {
            found = Some(item.choice);
        }
    });
    found
}

// ------------------------------------------------------------ play together

/// The games two companions play, in menu order (`GAMES` in
/// `apps/mate/src/types.ts`). A game's place here is part of its menu ids.
pub const GAMES: [&str; 8] = [
    "pattyCake",
    "rps",
    "dance",
    "highFive",
    "hug",
    "kiss",
    "pet",
    "chat",
];

/// The games for two women, and for a woman and the cat, whichever asks
/// (`PAIR_GAMES` in `apps/mate/src/types.ts`, "vv" and "vc").
const WOMEN: &[&str] = &[
    "pattyCake",
    "rps",
    "dance",
    "highFive",
    "hug",
    "kiss",
    "chat",
];
const WOMAN_AND_CAT: &[&str] = &["pattyCake", "dance", "pet", "chat"];

/// The games companion kinds `me` and `partner` can play, in menu order.
pub fn pair_games(me: Kind, partner: Kind) -> &'static [&'static str] {
    match (me, partner) {
        (Kind::Vrm, Kind::Vrm) => WOMEN,
        (Kind::Vrm, Kind::Cat) | (Kind::Cat, Kind::Vrm) => WOMAN_AND_CAT,
        (Kind::Cat, Kind::Cat) => &[],
    }
}

/// A game's label in the menu of a companion of kind `me`.
fn game_labels(game: &str, me: Kind) -> Option<Labels> {
    let (english, spanish) = match game {
        "pattyCake" => ("Pat-a-cake", "Palmas"),
        "rps" => ("Rock, paper, scissors", "Piedra, papel o tijera"),
        "dance" => ("Dance together", "Bailar juntos"),
        "highFive" => ("High five", "Chocar los cinco"),
        "hug" => ("Hug", "Abrazo"),
        "kiss" => ("Kiss on the cheek", "Beso en la mejilla"),
        // Kuro asks a woman for pets; a woman offers them to Kuro.
        "pet" if me == Kind::Cat => ("Ask for pets", "Pedir mimos"),
        "pet" => ("Pet her", "Acariciarla"),
        "chat" => ("Chat", "Charlar"),
        _ => return None,
    };
    Some(Labels { english, spanish })
}

const SURPRISE: Labels = Labels {
    english: "Surprise me",
    spanish: "Sorpréndeme",
};

/// "Play together" ids: `PLAY_FIRST + partner × PLAY_STRIDE`, plus 0 for her
/// pick or 1 + the game's place in `GAMES`. Well above the fixed items, and
/// within the 16 bits a menu id keeps in `WM_COMMAND`.
const PLAY_FIRST: usize = 1000;
const PLAY_STRIDE: usize = 16;
const _: () = assert!(GAMES.len() < PLAY_STRIDE);
const _: () = assert!(PLAY_FIRST + MAX_OUT * PLAY_STRIDE <= 0x8000);

/// The menu id of playing with companion `partner`: her pick, or `game`.
pub fn play_id(partner: usize, game: Option<&str>) -> Option<usize> {
    if partner >= MAX_OUT {
        return None;
    }
    let slot = match game {
        None => 0,
        Some(game) => 1 + GAMES.iter().position(|known| *known == game)?,
    };
    Some(PLAY_FIRST + partner * PLAY_STRIDE + slot)
}

fn play_choice(command: usize) -> Option<Choice> {
    let offset = command.checked_sub(PLAY_FIRST)?;
    let partner = offset / PLAY_STRIDE;
    if partner >= MAX_OUT {
        return None;
    }
    let game = match offset % PLAY_STRIDE {
        0 => None,
        slot => Some(*GAMES.get(slot - 1)?),
    };
    Some(Choice::Play { partner, game })
}

/// Another companion out, as the menu shows her.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Partner {
    pub index: usize,
    pub kind: Kind,
    pub name: String,
    /// Her window listens and she is on screen: she can be asked.
    pub ready: bool,
}

/// Who opened the menu, and who else is out.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Company {
    pub me: Kind,
    /// Companions may play together (`companion_social`).
    pub social: bool,
    /// The others, by index.
    pub partners: Vec<Partner>,
}

/// "Play together", ready to show.
#[derive(Debug, PartialEq, Eq)]
pub struct Together {
    pub label: &'static str,
    pub greyed: bool,
    pub partners: Vec<PartnerMenu>,
}

/// One partner's submenu.
#[derive(Debug, PartialEq, Eq)]
pub struct PartnerMenu {
    /// Her name, short and with `&` kept literal for Win32 menus.
    pub label: String,
    pub greyed: bool,
    pub entries: Vec<PlayEntry>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum PlayEntry {
    Item { id: usize, label: &'static str },
    Separator,
}

/// The most characters of a name the menu shows.
const NAME_CHARS: usize = 24;

/// A name as a menu label: on one line, at most `NAME_CHARS` characters
/// (then "…"), and `&` doubled so Windows does not take it for a shortcut.
pub fn menu_name(name: &str, index: usize) -> String {
    let clean: String = name
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let clean = clean.trim();
    if clean.is_empty() {
        return format!("#{}", index + 1);
    }
    let mut label = String::with_capacity(clean.len() + 4);
    for (count, c) in clean.chars().enumerate() {
        if count == NAME_CHARS {
            label.truncate(label.trim_end().len());
            label.push('…');
            break;
        }
        if c == '&' {
            label.push('&');
        }
        label.push(c);
    }
    label
}

/// "Play together" for `company`: greyed while games are off or nobody else
/// is out; a partner who cannot be asked now is greyed too.
pub fn together(labels: &Labels, company: &Company, spanish: bool) -> Together {
    let partners = company
        .partners
        .iter()
        .filter_map(|partner| {
            let mut entries = vec![PlayEntry::Item {
                id: play_id(partner.index, None)?,
                label: SURPRISE.pick(spanish),
            }];
            let games = pair_games(company.me, partner.kind);
            if !games.is_empty() {
                entries.push(PlayEntry::Separator);
            }
            for &game in games {
                if let (Some(id), Some(labels)) = (
                    play_id(partner.index, Some(game)),
                    game_labels(game, company.me),
                ) {
                    entries.push(PlayEntry::Item {
                        id,
                        label: labels.pick(spanish),
                    });
                }
            }
            Some(PartnerMenu {
                label: menu_name(&partner.name, partner.index),
                greyed: !partner.ready,
                entries,
            })
        })
        .collect::<Vec<_>>();
    Together {
        label: labels.pick(spanish),
        greyed: !company.social || partners.is_empty(),
        partners,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn items() -> Vec<(usize, &'static Item)> {
        let mut items = Vec::new();
        walk(&mut |step| {
            if let Step::Item(id, item) = step {
                items.push((id, item));
            }
        });
        items
    }

    fn together_labels() -> &'static Labels {
        let mut found = None;
        walk(&mut |step| {
            if let Step::Together(labels) = step {
                found = Some(labels);
            }
        });
        found.expect("Play together is in the menu")
    }

    fn partner(index: usize, kind: Kind, name: &str, ready: bool) -> Partner {
        Partner {
            index,
            kind,
            name: name.to_owned(),
            ready,
        }
    }

    fn ids(menu: &PartnerMenu) -> Vec<usize> {
        menu.entries
            .iter()
            .filter_map(|entry| match entry {
                PlayEntry::Item { id, .. } => Some(*id),
                PlayEntry::Separator => None,
            })
            .collect()
    }

    fn labels(menu: &PartnerMenu) -> Vec<&'static str> {
        menu.entries
            .iter()
            .map(|entry| match entry {
                PlayEntry::Item { label, .. } => *label,
                PlayEntry::Separator => "-",
            })
            .collect()
    }

    #[test]
    fn every_item_has_labels_and_a_distinct_nonzero_command() {
        let items = items();
        for (index, (id, item)) in items.iter().enumerate() {
            assert_eq!(*id, index + 1, "numbered in order from 1");
            assert!(*id < PLAY_FIRST, "below the play ids");
            assert_eq!(choice(*id), Some(item.choice));
            assert!(!item.english.is_empty() && !item.spanish.is_empty());
        }
        for (index, (_, item)) in items.iter().enumerate() {
            assert!(
                items[index + 1..]
                    .iter()
                    .all(|(_, other)| other.choice != item.choice),
                "{:?} once",
                item.choice
            );
        }
        assert_eq!(choice(0), None);
        assert_eq!(choice(items.len() + 1), None);
        assert_eq!(choice(PLAY_FIRST - 1), None);
        assert_eq!(choice(usize::MAX), None);
    }

    #[test]
    fn every_label_is_translated_but_the_names_that_are_the_same() {
        let mut same = Vec::new();
        walk(&mut |step| {
            let (english, spanish) = match step {
                Step::Item(_, item) => (item.english, item.spanish),
                Step::Open(submenu) => (submenu.english, submenu.spanish),
                Step::Together(labels) => (labels.english, labels.spanish),
                _ => return,
            };
            if english == spanish {
                same.push(english);
            }
        });
        assert_eq!(same, ["Idol pop", "Robot"]);
        for me in [Kind::Vrm, Kind::Cat] {
            for game in GAMES {
                let labels = game_labels(game, me).unwrap();
                assert_ne!(labels.english, labels.spanish, "{game}");
            }
        }
    }

    #[test]
    fn the_commands_are_those_the_front_end_knows() {
        // `Command` and `DANCES` in apps/mate/src/desktop.ts and types.ts.
        const DANCES: [&str; 6] = [
            "danceStep",
            "danceSpin",
            "danceWave",
            "danceHop",
            "danceIdol",
            "danceRobot",
        ];
        let mut dances = Vec::new();
        for (_, item) in items() {
            let Choice::Tell(command) = item.choice else {
                continue;
            };
            match command.strip_prefix("dance:") {
                Some(dance) => {
                    assert!(DANCES.contains(&dance), "{command}");
                    dances.push(dance);
                }
                None => assert!(
                    ["tuck", "return", "nap", "wake", "time", "chat", "dance"].contains(&command),
                    "{command}"
                ),
            }
        }
        assert_eq!(dances, DANCES, "every dance, in order");
        assert_eq!(
            Choice::Play {
                partner: 2,
                game: None
            }
            .command()
            .as_deref(),
            Some("play:2")
        );
        assert_eq!(
            Choice::Play {
                partner: 0,
                game: Some("pattyCake")
            }
            .command()
            .as_deref(),
            Some("play:0:pattyCake")
        );
        assert_eq!(
            Choice::Tell("dance:danceHop").command().as_deref(),
            Some("dance:danceHop")
        );
        assert_eq!(Choice::Settings.command(), None);
        assert_eq!(Choice::PutAway.command(), None);
    }

    #[test]
    fn the_dances_are_a_submenu_with_her_pick_first() {
        let mut steps = Vec::new();
        walk(&mut |step| steps.push(step));
        let open = steps
            .iter()
            .position(|step| matches!(step, Step::Open(submenu) if submenu.english == "Dance"))
            .unwrap();
        let close = steps
            .iter()
            .position(|step| matches!(step, Step::Close(_)))
            .unwrap();
        let inside = &steps[open + 1..close];
        assert_eq!(inside.len(), 8);
        assert!(
            matches!(inside[0], Step::Item(_, item) if item.choice == Choice::Tell("dance") && item.spanish == "Sorpréndeme")
        );
        assert_eq!(inside[1], Step::Separator);
        assert!(
            inside[2..]
                .iter()
                .all(|step| matches!(step, Step::Item(..)))
        );
        // Her own items come before and after it, then playing together.
        assert!(matches!(steps[0], Step::Item(1, item) if item.choice == Choice::Tell("time")));
        assert!(
            matches!(steps[close + 1], Step::Together(labels) if labels.english == "Play together" && labels.spanish == "Jugar juntos")
        );
        assert!(
            matches!(steps.last(), Some(Step::Item(_, item)) if item.choice == Choice::PutAway)
        );
    }

    #[test]
    fn the_games_match_the_front_end() {
        // `GAMES` and `PAIR_GAMES` in apps/mate/src/types.ts.
        assert_eq!(
            GAMES,
            [
                "pattyCake",
                "rps",
                "dance",
                "highFive",
                "hug",
                "kiss",
                "pet",
                "chat"
            ]
        );
        assert_eq!(
            pair_games(Kind::Vrm, Kind::Vrm),
            [
                "pattyCake",
                "rps",
                "dance",
                "highFive",
                "hug",
                "kiss",
                "chat"
            ]
        );
        assert_eq!(
            pair_games(Kind::Vrm, Kind::Cat),
            ["pattyCake", "dance", "pet", "chat"]
        );
        assert_eq!(
            pair_games(Kind::Cat, Kind::Vrm),
            pair_games(Kind::Vrm, Kind::Cat)
        );
        assert!(pair_games(Kind::Cat, Kind::Cat).is_empty());
        // Each pair's games keep the menu's order.
        for games in [WOMEN, WOMAN_AND_CAT] {
            let places: Vec<usize> = games
                .iter()
                .map(|game| GAMES.iter().position(|known| known == game).unwrap())
                .collect();
            assert!(places.windows(2).all(|pair| pair[0] < pair[1]));
        }
    }

    #[test]
    fn play_ids_round_trip_and_never_meet_the_fixed_items() {
        let fixed: Vec<usize> = items().iter().map(|(id, _)| *id).collect();
        let mut seen = Vec::new();
        for partner in 0..MAX_OUT {
            for game in std::iter::once(None).chain(GAMES.iter().copied().map(Some)) {
                let id = play_id(partner, game).unwrap();
                assert!(id != 0 && id <= 0xFFFF, "{id}");
                assert!(!fixed.contains(&id));
                assert_eq!(choice(id), Some(Choice::Play { partner, game }));
                seen.push(id);
            }
        }
        seen.sort_unstable();
        seen.dedup();
        assert_eq!(seen.len(), MAX_OUT * (GAMES.len() + 1), "all distinct");
        assert_eq!(play_id(MAX_OUT, None), None);
        assert_eq!(play_id(0, Some("tag")), None);
        // Ids between the games and the next partner stand for nothing.
        assert_eq!(choice(PLAY_FIRST + GAMES.len() + 1), None);
        assert_eq!(choice(PLAY_FIRST + MAX_OUT * PLAY_STRIDE), None);
    }

    #[test]
    fn a_woman_sees_each_partner_with_their_pair_games() {
        let company = Company {
            me: Kind::Vrm,
            social: true,
            partners: vec![
                partner(0, Kind::Vrm, "Chloe", true),
                partner(2, Kind::Cat, "Kuro", true),
            ],
        };
        let menu = together(together_labels(), &company, false);
        assert_eq!(menu.label, "Play together");
        assert!(!menu.greyed);
        assert_eq!(menu.partners.len(), 2);
        let chloe = &menu.partners[0];
        assert_eq!(chloe.label, "Chloe");
        assert!(!chloe.greyed);
        assert_eq!(
            labels(chloe),
            [
                "Surprise me",
                "-",
                "Pat-a-cake",
                "Rock, paper, scissors",
                "Dance together",
                "High five",
                "Hug",
                "Kiss on the cheek",
                "Chat"
            ]
        );
        let chosen: Vec<Option<Choice>> = ids(chloe).into_iter().map(choice).collect();
        assert_eq!(
            chosen[0],
            Some(Choice::Play {
                partner: 0,
                game: None
            })
        );
        assert_eq!(
            chosen[6],
            Some(Choice::Play {
                partner: 0,
                game: Some("kiss")
            })
        );
        let kuro = &menu.partners[1];
        assert_eq!(
            labels(kuro),
            [
                "Surprise me",
                "-",
                "Pat-a-cake",
                "Dance together",
                "Pet her",
                "Chat"
            ]
        );
        let commands: Vec<String> = ids(kuro)
            .into_iter()
            .map(|id| choice(id).unwrap().command().unwrap())
            .collect();
        assert_eq!(
            commands,
            [
                "play:2",
                "play:2:pattyCake",
                "play:2:dance",
                "play:2:pet",
                "play:2:chat"
            ]
        );
    }

    #[test]
    fn kuro_asks_for_pets_in_spanish_too() {
        let company = Company {
            me: Kind::Cat,
            social: true,
            partners: vec![partner(1, Kind::Vrm, "Plu", true)],
        };
        let menu = together(together_labels(), &company, true);
        assert_eq!(menu.label, "Jugar juntos");
        assert_eq!(
            labels(&menu.partners[0]),
            [
                "Sorpréndeme",
                "-",
                "Palmas",
                "Bailar juntos",
                "Pedir mimos",
                "Charlar"
            ]
        );
        let english = together(together_labels(), &company, false);
        assert!(labels(&english.partners[0]).contains(&"Ask for pets"));
        let woman = Company {
            me: Kind::Vrm,
            social: true,
            partners: vec![
                partner(0, Kind::Vrm, "Chloe", true),
                partner(2, Kind::Cat, "Kuro", true),
            ],
        };
        let spanish = together(together_labels(), &woman, true);
        assert_eq!(
            labels(&spanish.partners[0]),
            [
                "Sorpréndeme",
                "-",
                "Palmas",
                "Piedra, papel o tijera",
                "Bailar juntos",
                "Chocar los cinco",
                "Abrazo",
                "Beso en la mejilla",
                "Charlar"
            ]
        );
        assert!(labels(&spanish.partners[1]).contains(&"Acariciarla"));
    }

    #[test]
    fn greyed_while_games_are_off_alone_or_not_ready() {
        let labels = together_labels();
        let alone = Company {
            me: Kind::Vrm,
            social: true,
            partners: Vec::new(),
        };
        let menu = together(labels, &alone, false);
        assert!(menu.greyed);
        assert!(menu.partners.is_empty());

        let mut company = Company {
            me: Kind::Vrm,
            social: false,
            partners: vec![
                partner(0, Kind::Vrm, "Chloe", true),
                partner(3, Kind::Vrm, "Cute Girl", false),
            ],
        };
        assert!(together(labels, &company, false).greyed, "games off");
        company.social = true;
        let menu = together(labels, &company, false);
        assert!(!menu.greyed);
        assert!(!menu.partners[0].greyed);
        assert!(menu.partners[1].greyed, "not ready yet");
        // Still listed, with her games.
        assert_eq!(menu.partners[1].label, "Cute Girl");
        assert_eq!(ids(&menu.partners[1]).len(), 1 + WOMEN.len());
    }

    #[test]
    fn two_cats_only_get_her_pick() {
        let company = Company {
            me: Kind::Cat,
            social: true,
            partners: vec![partner(1, Kind::Cat, "Kuro", true)],
        };
        let menu = together(together_labels(), &company, false);
        assert_eq!(labels(&menu.partners[0]), ["Surprise me"]);
    }

    #[test]
    fn partners_past_the_last_window_are_left_out() {
        let company = Company {
            me: Kind::Vrm,
            social: true,
            partners: vec![partner(MAX_OUT, Kind::Vrm, "Nobody", true)],
        };
        let menu = together(together_labels(), &company, false);
        assert!(menu.partners.is_empty());
        assert!(menu.greyed);
    }

    #[test]
    fn names_are_short_one_line_and_keep_their_ampersands() {
        assert_eq!(menu_name("Chloe", 0), "Chloe");
        assert_eq!(menu_name("Tom & Jerry", 0), "Tom && Jerry");
        assert_eq!(menu_name("  a\tb\nc  ", 0), "a b c");
        assert_eq!(menu_name("", 4), "#5");
        assert_eq!(menu_name(" \r\n", 0), "#1");
        let long = "my-very-long-model-name-from-a-file";
        let short = menu_name(long, 0);
        assert_eq!(short, "my-very-long-model-name-…");
        assert_eq!(short.chars().count(), NAME_CHARS + 1);
        // A space at the cut is not kept before the ellipsis.
        assert_eq!(
            menu_name("abcdefghijklmnopqrstuvw xyz", 0),
            "abcdefghijklmnopqrstuvw…"
        );
        assert_eq!(
            menu_name("ñandú ñandú ñandú ñandú ñandú", 0),
            "ñandú ñandú ñandú ñandú…"
        );
        // Ampersands count once toward the length.
        assert_eq!(
            menu_name(&"&".repeat(30), 0),
            format!("{}…", "&&".repeat(24))
        );
    }
}
