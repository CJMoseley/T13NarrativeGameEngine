//! Canonical T13 `scopes.json` privacy levels and terminology enforcement.

/// Canonical T13 visibility scopes (`0=dev`..`9=private`, `3=ref` Referee-only).
#[repr(u8)]
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum ScopeLevel {
    Dev = 0,
    Public = 1,
    Player = 2,
    Referee = 3,
    Private = 9,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ScopedItem<T> {
    pub scope: ScopeLevel,
    pub payload: T,
}

/// Filters items so a caller at `viewer_scope` never receives Referee-only (`3=ref`)
/// or higher-privilege private secrets.
pub fn redact_for_scope<T: Clone>(viewer_scope: ScopeLevel, items: &[ScopedItem<T>]) -> Vec<T> {
    items
        .iter()
        .filter(|item| match viewer_scope {
            ScopeLevel::Dev | ScopeLevel::Private => true,
            ScopeLevel::Referee => item.scope <= ScopeLevel::Referee,
            ScopeLevel::Player | ScopeLevel::Public => item.scope <= ScopeLevel::Player,
        })
        .map(|item| item.payload.clone())
        .collect()
}

/// Validates that text obeys canonical T13 terminology by rejecting standalone
/// disallowed RPG tokens (`HP`, `XP`) using word-boundary checks (so legitimate
/// words like `ship`, `expert`, or `experience` pass cleanly).
pub fn validate_t13_terminology(text: &str) -> Result<(), String> {
    for token in text.split(|c: char| !c.is_ascii_alphanumeric()) {
        if token.is_empty() {
            continue;
        }
        if token.eq_ignore_ascii_case("hp") || token.eq_ignore_ascii_case("xp") {
            return Err(format!(
                "Disallowed non-T13 terminology token '{token}' detected"
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scope_redaction_blocks_referee_secrets_from_players() {
        let items = vec![
            ScopedItem { scope: ScopeLevel::Public, payload: "public lore" },
            ScopedItem { scope: ScopeLevel::Player, payload: "player clue" },
            ScopedItem { scope: ScopeLevel::Referee, payload: "hidden stake" },
            ScopedItem { scope: ScopeLevel::Private, payload: "dev note" },
        ];
        assert_eq!(
            redact_for_scope(ScopeLevel::Player, &items),
            vec!["public lore", "player clue"]
        );
        assert_eq!(
            redact_for_scope(ScopeLevel::Referee, &items),
            vec!["public lore", "player clue", "hidden stake"]
        );
    }

    #[test]
    fn terminology_validator_uses_word_boundaries() {
        assert!(validate_t13_terminology("The ship expert gained Sway and Yarn.").is_ok());
        assert!(validate_t13_terminology("Player takes 5 HP damage").is_err());
        assert!(validate_t13_terminology("Award 100 xp now!").is_err());
    }
}
