//! Developmental programming curriculum generator (Hello World -> tested modules).

use super::record::CurriculumRecord;

const HELLO_WORLDS: &[(&str, &str, &str)] = &[
    ("rust", "fn main() { println!(\"Hello, World!\"); }", "rust"),
    ("c", "#include <stdio.h>\nint main(void){ puts(\"Hello, World!\"); return 0; }", "c"),
    ("cpp", "#include <iostream>\nint main(){ std::cout << \"Hello, World!\\n\"; }", "cpp"),
    ("python", "print(\"Hello, World!\")", "python"),
    ("javascript", "console.log(\"Hello, World!\");", "javascript"),
    ("typescript", "console.log(\"Hello, World!\" as string);", "typescript"),
    ("go", "package main\nimport \"fmt\"\nfunc main(){ fmt.Println(\"Hello, World!\") }", "go"),
    ("java", "class Main { public static void main(String[] a){ System.out.println(\"Hello, World!\"); } }", "java"),
    ("csharp", "System.Console.WriteLine(\"Hello, World!\");", "csharp"),
    ("lua", "print(\"Hello, World!\")", "lua"),
    ("ruby", "puts \"Hello, World!\"", "ruby"),
    ("bash", "echo \"Hello, World!\"", "bash"),
    ("haskell", "main = putStrLn \"Hello, World!\"", "haskell"),
];

const LOOPS: &[(&str, &str)] = &[
    ("rust", "fn sum_to(n: u32) -> u32 { (1..=n).sum() } // sum_to(5) == 15"),
    ("python", "def sum_to(n): return sum(range(1, n+1)) # sum_to(5) == 15"),
    ("javascript", "function sumTo(n){ let s=0; for(let i=1;i<=n;i++) s+=i; return s; } // 15"),
    ("c", "int sum_to(int n){ int s=0; for(int i=1;i<=n;i++) s+=i; return s; } /* 15 */"),
    ("go", "func sumTo(n int) int { s:=0; for i:=1;i<=n;i++ { s+=i }; return s } // 15"),
    ("lua", "function sum_to(n) local s=0 for i=1,n do s=s+i end return s end -- 15"),
];

pub fn generate_code(per_tier: usize) -> Vec<CurriculumRecord> {
    let mut recs = Vec::new();
    for i in 0..per_tier.min(HELLO_WORLDS.len()) {
        let (lang, code, tag) = HELLO_WORLDS[i];
        recs.push(CurriculumRecord {
            id: format!("code_t1_{i}"),
            tier: 1,
            domain: "programming".to_string(),
            modality: "code".to_string(),
            group_id: Some("hello_world".to_string()),
            text: format!("Hello World in {lang}:\n{code}"),
            asset: None,
            content_tag: format!("code/{tag}/utf8"),
            source: "curriculum_v0a3::code_gen".to_string(),
        });
    }
    for i in 0..per_tier {
        let (lang, code) = LOOPS[i % LOOPS.len()];
        recs.push(CurriculumRecord {
            id: format!("code_t2_{i}"),
            tier: 2,
            domain: "programming".to_string(),
            modality: "code".to_string(),
            group_id: Some("sum_1_to_n".to_string()),
            text: format!("Function sum_to(n) in {lang}:\n{code}"),
            asset: None,
            content_tag: format!("code/{lang}/utf8"),
            source: "curriculum_v0a3::code_gen".to_string(),
        });
    }
    for i in 0..per_tier {
        let n = (i % 10) + 1;
        let expected = n * (n + 1) / 2;
        recs.push(CurriculumRecord {
            id: format!("code_t3_{i}"),
            tier: 3,
            domain: "programming".to_string(),
            modality: "code".to_string(),
            group_id: None,
            text: format!(
                "pub fn tri(n: u32) -> u32 {{ n * (n + 1) / 2 }}\n#[test] fn test_tri_{n}() {{ assert_eq!(tri({n}), {expected}); }}"
            ),
            asset: None,
            content_tag: "code/rust/utf8".to_string(),
            source: "curriculum_v0a3::code_gen".to_string(),
        });
    }
    recs
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_gen_includes_at_least_ten_hello_worlds() {
        let r = generate_code(20);
        let t1 = r.iter().filter(|x| x.tier == 1).count();
        assert!(t1 >= 10);
    }
}
