//! The companion's menu: what it offers and what each choice does. The
//! native popup itself is in `native`.

/// What an item does.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Choice {
    /// A command for the companion that opened the menu (`Command` in
    /// `apps/mate/src/desktop.ts`).
    Tell(&'static str),
    /// Settings, open at the companions section.
    Settings,
    /// Turns companions off.
    PutAway,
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
    tell("play", "Play together", "Jugar juntos"),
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
            }
        }
    }
    entries(MENU, &mut 0, visit);
}

/// The choice a menu command id stands for.
pub fn choice(command: usize) -> Option<Choice> {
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

/// Whether a choice needs another companion on screen (greyed out alone).
pub fn needs_company(choice: Choice) -> bool {
    choice == Choice::Tell("play")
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

    #[test]
    fn every_item_has_labels_and_a_distinct_nonzero_command() {
        let items = items();
        for (index, (id, item)) in items.iter().enumerate() {
            assert_eq!(*id, index + 1, "numbered in order from 1");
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
        assert_eq!(choice(usize::MAX), None);
    }

    #[test]
    fn every_label_is_translated_but_the_names_that_are_the_same() {
        let mut same = Vec::new();
        walk(&mut |step| {
            let (english, spanish) = match step {
                Step::Item(_, item) => (item.english, item.spanish),
                Step::Open(submenu) => (submenu.english, submenu.spanish),
                _ => return,
            };
            if english == spanish {
                same.push(english);
            }
        });
        assert_eq!(same, ["Idol pop", "Robot"]);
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
                    [
                        "tuck", "return", "nap", "wake", "time", "chat", "play", "dance"
                    ]
                    .contains(&command),
                    "{command}"
                ),
            }
        }
        assert_eq!(dances, DANCES, "every dance, in order");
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
        // Her own items come before and after it.
        assert!(matches!(steps[0], Step::Item(1, item) if item.choice == Choice::Tell("time")));
        assert!(
            matches!(steps[close + 1], Step::Item(_, item) if item.choice == Choice::Tell("play") && item.spanish == "Jugar juntos")
        );
        assert!(
            matches!(steps.last(), Some(Step::Item(_, item)) if item.choice == Choice::PutAway)
        );
    }

    #[test]
    fn only_playing_together_needs_company() {
        for (_, item) in items() {
            assert_eq!(
                needs_company(item.choice),
                item.choice == Choice::Tell("play")
            );
        }
    }
}
