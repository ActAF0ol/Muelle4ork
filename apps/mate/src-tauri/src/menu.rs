//! The companion's menu: what it offers and what each choice does. The
//! native popup itself is in `native`.
//!
//! Most of it is fixed (`MENU`). "Play together" is made each time the menu
//! opens (`together`): one submenu per other companion out, each with her
//! pick and the games that pair can play. So is "Eat together" (`meals`):
//! one submenu per meal, each with "Just me" and whom she can eat with.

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
    /// Have `meal` (one of `MEALS`) with the companion whose index is
    /// `with`, or alone when `with` is her own index ("Just me").
    Meal { meal: &'static str, with: usize },
    /// Turns "Play with the pointer" on or off for her alone (0.1.63):
    /// `companionCharacterSettings.<id>.play`. A check item.
    Pointer,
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
            Self::Meal { meal, with } => Some(format!("meal:{meal}:{with}")),
            Self::Pointer | Self::Settings | Self::PutAway => None,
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

impl Item {
    /// For a check item, whether it shows its check mark in the menu of
    /// `company`'s companion; `None` for any other item.
    pub fn checked(&self, company: &Company) -> Option<bool> {
        match self.choice {
            Choice::Pointer => Some(company.pointer),
            _ => None,
        }
    }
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
    /// The "Eat together" submenu, made when the menu opens (`meals`).
    Meals(Labels),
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
    Entry::Meals(Labels {
        english: "Eat together",
        spanish: "Comer juntos",
    }),
    Entry::Separator,
    tell("nap", "Take a nap", "Echa una siesta"),
    tell("wake", "Wake up", "Despierta"),
    tell("tuck", "Tuck away", "Escóndete"),
    tell("return", "Come back", "Vuelve"),
    Entry::Separator,
    Entry::Item(Item {
        choice: Choice::Pointer,
        english: "Play with the pointer",
        spanish: "Jugar con el puntero",
    }),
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
    /// Where "Eat together" goes.
    Meals(&'static Labels),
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
                Entry::Meals(labels) => visit(Step::Meals(labels)),
            }
        }
    }
    entries(MENU, &mut 0, visit);
}

/// The choice a menu command id stands for.
pub fn choice(command: usize) -> Option<Choice> {
    if command >= MEAL_FIRST {
        return meal_choice(command);
    }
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
    /// Her window listens, she is on screen and she plays with the others
    /// (her `companion_social`): she can be asked.
    pub ready: bool,
}

/// Who opened the menu, and who else is out.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Company {
    pub me: Kind,
    /// Her own window's index: "Just me" at a meal.
    pub index: usize,
    /// She may play with the others (her `companion_social`).
    pub social: bool,
    /// She plays with the pointer (her `companion_play`): the check mark of
    /// "Play with the pointer".
    pub pointer: bool,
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

// ------------------------------------------------------------- eat together

/// The meals, in menu order (`MEALS` in `apps/mate/src/types.ts`). A meal's
/// place here is part of its menu ids.
pub const MEALS: [&str; 3] = ["cafe", "meal", "dessert"];

/// A meal's label.
fn meal_labels(meal: &str) -> Option<Labels> {
    let (english, spanish) = match meal {
        "cafe" => ("Café", "Café"),
        "meal" => ("Meal", "Comida"),
        "dessert" => ("Dessert", "Postre"),
        _ => return None,
    };
    Some(Labels { english, spanish })
}

const JUST_ME: Labels = Labels {
    english: "Just me",
    spanish: "Solo yo",
};

/// "Eat together" ids: `MEAL_FIRST` for her pick of meal and company
/// ("meal"), else `MEAL_FIRST + 1 + the meal's place in MEALS × MAX_OUT +
/// the index she eats with`. Above every play id, and within the 16 bits a
/// menu id keeps in `WM_COMMAND`.
const MEAL_FIRST: usize = 3000;
const MEAL_STRIDE: usize = MAX_OUT;
const _: () = assert!(MEAL_FIRST >= PLAY_FIRST + MAX_OUT * PLAY_STRIDE);
const _: () = assert!(MEAL_FIRST + 1 + MEALS.len() * MEAL_STRIDE <= 0x8000);

/// The menu id of `meal` with companion `with` (her own index: alone).
pub fn meal_id(meal: &str, with: usize) -> Option<usize> {
    if with >= MAX_OUT {
        return None;
    }
    let place = MEALS.iter().position(|known| *known == meal)?;
    Some(MEAL_FIRST + 1 + place * MEAL_STRIDE + with)
}

fn meal_choice(command: usize) -> Option<Choice> {
    let offset = command.checked_sub(MEAL_FIRST)?;
    let Some(offset) = offset.checked_sub(1) else {
        return Some(Choice::Tell("meal"));
    };
    let meal = *MEALS.get(offset / MEAL_STRIDE)?;
    Some(Choice::Meal {
        meal,
        with: offset % MEAL_STRIDE,
    })
}

/// "Eat together", ready to show.
#[derive(Debug, PartialEq, Eq)]
pub struct Meals {
    pub label: &'static str,
    pub greyed: bool,
    /// One submenu per meal, in `MEALS` order.
    pub meals: Vec<MealMenu>,
    /// "Surprise me": her pick of meal, with whoever is free nearby.
    pub surprise: (usize, &'static str),
}

/// One meal's submenu.
#[derive(Debug, PartialEq, Eq)]
pub struct MealMenu {
    pub label: &'static str,
    pub greyed: bool,
    pub entries: Vec<MealEntry>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum MealEntry {
    /// "Just me", or a companion to eat with: her name, short and with `&`
    /// kept literal for Win32 menus; greyed when she cannot be asked now.
    Item {
        id: usize,
        label: String,
        greyed: bool,
    },
    Separator,
}

/// "Eat together" for `company`. A woman can always eat alone ("Just me");
/// her partners are the others out, women and Kuro. Kuro never eats alone:
/// her partners are the women, and with none out (or games off) the whole
/// submenu is greyed. A partner who cannot be asked now, or any while games
/// are off (`social`), is greyed.
pub fn meals(labels: &Labels, company: &Company, spanish: bool) -> Meals {
    let alone = company.me == Kind::Vrm && company.index < MAX_OUT;
    let partners: Vec<&Partner> = company
        .partners
        .iter()
        .filter(|partner| {
            partner.index < MAX_OUT
                && partner.index != company.index
                && (company.me == Kind::Vrm || partner.kind == Kind::Vrm)
        })
        .collect();
    let meals = MEALS
        .iter()
        .filter_map(|&meal| {
            let labels = meal_labels(meal)?;
            let mut entries = Vec::new();
            if alone {
                entries.push(MealEntry::Item {
                    id: meal_id(meal, company.index)?,
                    label: JUST_ME.pick(spanish).to_owned(),
                    greyed: false,
                });
                if !partners.is_empty() {
                    entries.push(MealEntry::Separator);
                }
            }
            for partner in &partners {
                entries.push(MealEntry::Item {
                    id: meal_id(meal, partner.index)?,
                    label: menu_name(&partner.name, partner.index),
                    greyed: !partner.ready || !company.social,
                });
            }
            Some(MealMenu {
                label: labels.pick(spanish),
                greyed: entries.is_empty(),
                entries,
            })
        })
        .collect::<Vec<_>>();
    Meals {
        label: labels.pick(spanish),
        // Kuro with nobody she may eat with now has nothing to pick.
        greyed: meals.iter().all(|meal| meal.greyed) || (!alone && !company.social),
        meals,
        surprise: (MEAL_FIRST, SURPRISE.pick(spanish)),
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

    fn meals_labels() -> &'static Labels {
        let mut found = None;
        walk(&mut |step| {
            if let Step::Meals(labels) = step {
                found = Some(labels);
            }
        });
        found.expect("Eat together is in the menu")
    }

    fn meal_ids(menu: &MealMenu) -> Vec<usize> {
        menu.entries
            .iter()
            .filter_map(|entry| match entry {
                MealEntry::Item { id, .. } => Some(*id),
                MealEntry::Separator => None,
            })
            .collect()
    }

    /// Each entry's label, "-" for a separator and a "(greyed)" mark.
    fn meal_entries(menu: &MealMenu) -> Vec<String> {
        menu.entries
            .iter()
            .map(|entry| match entry {
                MealEntry::Item { label, greyed, .. } if *greyed => format!("({label})"),
                MealEntry::Item { label, .. } => label.clone(),
                MealEntry::Separator => "-".to_owned(),
            })
            .collect()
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
                Step::Together(labels) | Step::Meals(labels) => (labels.english, labels.spanish),
                _ => return,
            };
            if english == spanish {
                same.push(english);
            }
        });
        assert_eq!(same, ["Idol pop", "Robot"]);
        for meal in MEALS {
            let labels = meal_labels(meal).unwrap();
            assert!(!labels.english.is_empty() && !labels.spanish.is_empty());
            if meal != "cafe" {
                assert_ne!(labels.english, labels.spanish, "{meal}");
            }
        }
        assert_ne!(JUST_ME.english, JUST_ME.spanish);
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
        // Meals: "meal", or "meal:<meal>:<index>" (`MEALS` in types.ts).
        let known = |command: &str| {
            if command == "meal" {
                return true;
            }
            let mut parts = command.split(':');
            parts.next() == Some("meal")
                && parts.next().is_some_and(|meal| MEALS.contains(&meal))
                && parts.next().is_some_and(|index| {
                    !index.is_empty() && index.bytes().all(|b| b.is_ascii_digit())
                })
                && parts.next().is_none()
        };
        let mut meal_commands = Vec::new();
        for me in [Kind::Vrm, Kind::Cat] {
            let company = Company {
                me,
                index: 1,
                social: true,
                pointer: true,
                partners: vec![
                    partner(0, Kind::Vrm, "Chloe", true),
                    partner(2, Kind::Cat, "Kuro", false),
                    partner(3, Kind::Vrm, "Lizzy", true),
                ],
            };
            let menu = meals(meals_labels(), &company, false);
            meal_commands.push(choice(menu.surprise.0).unwrap().command().unwrap());
            for meal in &menu.meals {
                for id in meal_ids(meal) {
                    meal_commands.push(choice(id).unwrap().command().unwrap());
                }
            }
        }
        assert!(!meal_commands.is_empty());
        for command in &meal_commands {
            assert!(known(command), "{command}");
        }
        assert!(meal_commands.contains(&"meal".to_owned()));
        assert!(meal_commands.contains(&"meal:cafe:1".to_owned()), "Just me");
        assert!(meal_commands.contains(&"meal:dessert:3".to_owned()));
        assert_eq!(
            Choice::Meal {
                meal: "meal",
                with: 2
            }
            .command()
            .as_deref(),
            Some("meal:meal:2")
        );
        for bad in [
            "meals",
            "meal:",
            "meal:brunch:1",
            "meal:cafe",
            "meal:cafe:",
            "meal:cafe:x",
            "meal:cafe:1:2",
            "meal:Cafe:1",
        ] {
            assert!(!known(bad), "{bad}");
        }
        assert_eq!(meal_id("brunch", 0), None);
        assert_eq!(meal_id("cafe", MAX_OUT), None);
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
            matches!(steps[close + 2], Step::Meals(labels) if labels.english == "Eat together" && labels.spanish == "Comer juntos")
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
            index: 1,
            social: true,
            pointer: true,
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
            index: 0,
            social: true,
            pointer: true,
            partners: vec![partner(1, Kind::Vrm, "Ashley", true)],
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
            index: 1,
            social: true,
            pointer: true,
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
            index: 0,
            social: true,
            pointer: true,
            partners: Vec::new(),
        };
        let menu = together(labels, &alone, false);
        assert!(menu.greyed);
        assert!(menu.partners.is_empty());

        let mut company = Company {
            me: Kind::Vrm,
            index: 1,
            social: false,
            pointer: true,
            partners: vec![
                partner(0, Kind::Vrm, "Chloe", true),
                partner(3, Kind::Vrm, "Lizzy", false),
            ],
        };
        assert!(together(labels, &company, false).greyed, "games off");
        company.social = true;
        let menu = together(labels, &company, false);
        assert!(!menu.greyed);
        assert!(!menu.partners[0].greyed);
        assert!(menu.partners[1].greyed, "not ready yet");
        // Still listed, with her games.
        assert_eq!(menu.partners[1].label, "Lizzy");
        assert_eq!(ids(&menu.partners[1]).len(), 1 + WOMEN.len());
    }

    #[test]
    fn two_cats_only_get_her_pick() {
        let company = Company {
            me: Kind::Cat,
            index: 0,
            social: true,
            pointer: true,
            partners: vec![partner(1, Kind::Cat, "Kuro", true)],
        };
        let menu = together(together_labels(), &company, false);
        assert_eq!(labels(&menu.partners[0]), ["Surprise me"]);
    }

    #[test]
    fn partners_past_the_last_window_are_left_out() {
        let company = Company {
            me: Kind::Vrm,
            index: 0,
            social: true,
            pointer: true,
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

    #[test]
    fn meal_ids_round_trip_and_never_meet_other_items() {
        let fixed: Vec<usize> = items().iter().map(|(id, _)| *id).collect();
        let mut plays = Vec::new();
        for partner in 0..MAX_OUT {
            for game in std::iter::once(None).chain(GAMES.iter().copied().map(Some)) {
                plays.push(play_id(partner, game).unwrap());
            }
        }
        let mut seen = vec![MEAL_FIRST];
        assert_eq!(choice(MEAL_FIRST), Some(Choice::Tell("meal")));
        for meal in MEALS {
            for with in 0..MAX_OUT {
                let id = meal_id(meal, with).unwrap();
                assert!(id != 0 && id <= 0xFFFF, "{id}");
                assert!(!fixed.contains(&id) && !plays.contains(&id), "{id}");
                assert_eq!(choice(id), Some(Choice::Meal { meal, with }));
                seen.push(id);
            }
        }
        assert!(!fixed.contains(&MEAL_FIRST) && !plays.contains(&MEAL_FIRST));
        seen.sort_unstable();
        seen.dedup();
        assert_eq!(seen.len(), 1 + MEALS.len() * MAX_OUT, "all distinct");
        // Past the last meal, and between the plays and the meals: nothing.
        assert_eq!(choice(MEAL_FIRST + 1 + MEALS.len() * MAX_OUT), None);
        assert_eq!(choice(MEAL_FIRST - 1), None);
        assert_eq!(choice(PLAY_FIRST + MAX_OUT * PLAY_STRIDE), None);
    }

    #[test]
    fn the_meals_match_the_front_end() {
        // `MEALS` in apps/mate/src/types.ts, in the menu's order.
        assert_eq!(MEALS, ["cafe", "meal", "dessert"]);
        let company = Company {
            me: Kind::Vrm,
            index: 0,
            social: true,
            pointer: true,
            partners: Vec::new(),
        };
        let menu = meals(meals_labels(), &company, false);
        let labels: Vec<&str> = menu.meals.iter().map(|meal| meal.label).collect();
        assert_eq!(labels, ["Café", "Meal", "Dessert"]);
        assert_eq!(menu.surprise, (MEAL_FIRST, "Surprise me"));
    }

    #[test]
    fn a_woman_can_eat_alone_or_with_anyone_out() {
        let company = Company {
            me: Kind::Vrm,
            index: 1,
            social: true,
            pointer: true,
            partners: vec![
                partner(0, Kind::Vrm, "Chloe", true),
                partner(2, Kind::Cat, "Kuro", true),
                partner(3, Kind::Vrm, "Lizzy", false),
            ],
        };
        let menu = meals(meals_labels(), &company, false);
        assert_eq!(menu.label, "Eat together");
        assert!(!menu.greyed);
        assert_eq!(menu.meals.len(), MEALS.len());
        for (meal, name) in menu.meals.iter().zip(MEALS) {
            assert!(!meal.greyed);
            assert_eq!(
                meal_entries(meal),
                ["Just me", "-", "Chloe", "Kuro", "(Lizzy)"],
                "{name}"
            );
            let commands: Vec<String> = meal_ids(meal)
                .into_iter()
                .map(|id| choice(id).unwrap().command().unwrap())
                .collect();
            assert_eq!(
                commands,
                [1, 0, 2, 3].map(|with| format!("meal:{name}:{with}")),
                "Just me is her own index"
            );
        }
        // Alone, she still has "Just me" (and no separator).
        let alone = Company {
            partners: Vec::new(),
            ..company.clone()
        };
        let menu = meals(meals_labels(), &alone, false);
        assert!(!menu.greyed);
        assert_eq!(meal_entries(&menu.meals[0]), ["Just me"]);
        // Games off: she eats alone; the others are greyed.
        let off = Company {
            social: false,
            pointer: true,
            ..company
        };
        let menu = meals(meals_labels(), &off, false);
        assert!(!menu.greyed);
        assert_eq!(
            meal_entries(&menu.meals[1]),
            ["Just me", "-", "(Chloe)", "(Kuro)", "(Lizzy)"]
        );
    }

    #[test]
    fn kuro_never_eats_alone_and_only_with_women() {
        let company = Company {
            me: Kind::Cat,
            index: 2,
            social: true,
            pointer: true,
            partners: vec![
                partner(0, Kind::Vrm, "Chloe", true),
                partner(1, Kind::Cat, "Kuro", true),
                partner(3, Kind::Vrm, "Ashley", false),
            ],
        };
        let menu = meals(meals_labels(), &company, false);
        assert!(!menu.greyed);
        for (meal, name) in menu.meals.iter().zip(MEALS) {
            assert!(!meal.greyed);
            assert_eq!(meal_entries(meal), ["Chloe", "(Ashley)"], "{name}");
            let commands: Vec<String> = meal_ids(meal)
                .into_iter()
                .map(|id| choice(id).unwrap().command().unwrap())
                .collect();
            assert_eq!(commands, [0, 3].map(|with| format!("meal:{name}:{with}")));
        }
        assert_eq!(choice(menu.surprise.0), Some(Choice::Tell("meal")));
        // No woman out: nothing to pick.
        for partners in [Vec::new(), vec![partner(1, Kind::Cat, "Kuro", true)]] {
            let lonely = Company {
                partners,
                ..company.clone()
            };
            let menu = meals(meals_labels(), &lonely, false);
            assert!(menu.greyed);
            assert!(
                menu.meals
                    .iter()
                    .all(|meal| meal.greyed && meal.entries.is_empty())
            );
        }
        // Games off: nobody she may eat with.
        let off = Company {
            social: false,
            pointer: true,
            ..company
        };
        assert!(meals(meals_labels(), &off, false).greyed);
    }

    #[test]
    fn eating_together_speaks_spanish() {
        let company = Company {
            me: Kind::Vrm,
            index: 0,
            social: true,
            pointer: true,
            partners: vec![partner(1, Kind::Vrm, "Tom & Jerry", true)],
        };
        let menu = meals(meals_labels(), &company, true);
        assert_eq!(menu.label, "Comer juntos");
        let labels: Vec<&str> = menu.meals.iter().map(|meal| meal.label).collect();
        assert_eq!(labels, ["Café", "Comida", "Postre"]);
        assert_eq!(
            meal_entries(&menu.meals[2]),
            ["Solo yo", "-", "Tom && Jerry"]
        );
        assert_eq!(menu.surprise.1, "Sorpréndeme");
    }

    #[test]
    fn meal_partners_past_the_last_window_are_left_out() {
        let company = Company {
            me: Kind::Vrm,
            index: MAX_OUT,
            social: true,
            pointer: true,
            partners: vec![partner(MAX_OUT + 1, Kind::Vrm, "Nobody", true)],
        };
        let menu = meals(meals_labels(), &company, false);
        assert!(menu.greyed);
        assert!(menu.meals.iter().all(|meal| meal.entries.is_empty()));
    }

    #[test]
    fn play_with_the_pointer_is_a_check_item_showing_her_own_choice() {
        let pointer: Vec<(usize, &Item)> = items()
            .into_iter()
            .filter(|(_, item)| item.choice == Choice::Pointer)
            .collect();
        let [(id, item)] = pointer[..] else {
            panic!("once in the menu: {pointer:?}");
        };
        assert_eq!(item.english, "Play with the pointer");
        assert_eq!(item.spanish, "Jugar con el puntero");
        assert_eq!(choice(id), Some(Choice::Pointer));
        assert_eq!(Choice::Pointer.command(), None, "not for the front end");
        let mut company = Company {
            me: Kind::Cat,
            index: 0,
            social: true,
            pointer: true,
            partners: Vec::new(),
        };
        assert_eq!(item.checked(&company), Some(true));
        company.pointer = false;
        assert_eq!(item.checked(&company), Some(false));
        // Every other item has no check mark.
        for (_, other) in items() {
            if other.choice != Choice::Pointer {
                assert_eq!(other.checked(&company), None, "{:?}", other.choice);
            }
        }
        // With her settings, just before "Companion settings…".
        let order: Vec<Choice> = items().iter().map(|(_, item)| item.choice).collect();
        assert_eq!(
            order[order.len() - 3..],
            [Choice::Pointer, Choice::Settings, Choice::PutAway]
        );
    }

    #[test]
    fn a_partner_who_does_not_play_with_the_others_is_greyed() {
        // `app::company` marks her not ready when her own "Play with each
        // other" is off; she can't be asked for a game or a meal.
        let company = Company {
            me: Kind::Vrm,
            index: 0,
            social: true,
            pointer: true,
            partners: vec![
                partner(1, Kind::Vrm, "Chloe", false),
                partner(2, Kind::Vrm, "Ashley", true),
            ],
        };
        let menu = together(together_labels(), &company, false);
        assert!(!menu.greyed);
        assert!(menu.partners[0].greyed && !menu.partners[1].greyed);
        let meals = meals(meals_labels(), &company, false);
        assert_eq!(
            meal_entries(&meals.meals[0]),
            ["Just me", "-", "(Chloe)", "Ashley"]
        );
    }
}
