//! The companion's menu: what it offers and what each choice does. The
//! native popup itself is in `native`.

/// One entry of the menu, in order; `None` is a separator.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Choice {
    /// A command for the companion that opened the menu.
    Tell(&'static str),
    /// Settings, open at the companions section.
    Settings,
    /// Turns companions off.
    PutAway,
}

pub const ITEMS: [Option<Choice>; 8] = [
    Some(Choice::Tell("time")),
    Some(Choice::Tell("nap")),
    Some(Choice::Tell("wake")),
    Some(Choice::Tell("tuck")),
    Some(Choice::Tell("return")),
    None,
    Some(Choice::Settings),
    Some(Choice::PutAway),
];

/// The label of a choice, in English or in Spanish.
pub fn label(choice: Choice, spanish: bool) -> &'static str {
    match (choice, spanish) {
        (Choice::Tell("time"), false) => "Tell me the time",
        (Choice::Tell("time"), true) => "Dime la hora",
        (Choice::Tell("nap"), false) => "Take a nap",
        (Choice::Tell("nap"), true) => "Echa una siesta",
        (Choice::Tell("wake"), false) => "Wake up",
        (Choice::Tell("wake"), true) => "Despierta",
        (Choice::Tell("tuck"), false) => "Tuck away",
        (Choice::Tell("tuck"), true) => "Escóndete",
        (Choice::Tell(_), false) => "Come back",
        (Choice::Tell(_), true) => "Vuelve",
        (Choice::Settings, false) => "Companion settings…",
        (Choice::Settings, true) => "Ajustes de compañeros…",
        (Choice::PutAway, false) => "Put companions away",
        (Choice::PutAway, true) => "Guardar a los compañeros",
    }
}

/// The menu command id of the entry at `index` in `ITEMS` (never 0, which
/// `TrackPopupMenuEx` returns for "nothing chosen").
pub fn command_id(index: usize) -> usize {
    index + 1
}

/// The choice a menu command id stands for.
pub fn choice(command: usize) -> Option<Choice> {
    ITEMS.get(command.checked_sub(1)?).copied().flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_entry_has_a_label_and_a_distinct_command() {
        for (index, item) in ITEMS.iter().enumerate() {
            let Some(item) = item else { continue };
            assert_eq!(choice(command_id(index)), Some(*item));
            assert!(!label(*item, false).is_empty() && !label(*item, true).is_empty());
            assert_ne!(label(*item, false), label(*item, true));
        }
        assert_eq!(choice(0), None);
        assert_eq!(choice(6), None, "the separator");
        assert_eq!(choice(99), None);
        assert_eq!(label(Choice::Tell("return"), false), "Come back");
    }
}
