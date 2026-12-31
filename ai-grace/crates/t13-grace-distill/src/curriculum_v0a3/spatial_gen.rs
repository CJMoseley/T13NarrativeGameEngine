//! Procedural game-engine spatial scenes with BFS shortest-path answers.

use std::collections::VecDeque;
use std::fs;
use std::path::Path;

use super::record::CurriculumRecord;
use super::shape_gen::RgbCanvas;
use super::Rng;

pub fn bfs_shortest_path(grid: &[Vec<bool>], start: (usize, usize), goal: (usize, usize)) -> Option<usize> {
    let h = grid.len();
    let w = grid.first()?.len();
    let mut visited = vec![vec![false; w]; h];
    let mut q = VecDeque::new();
    q.push_back((start.0, start.1, 0usize));
    visited[start.1][start.0] = true;
    while let Some((x, y, d)) = q.pop_front() {
        if (x, y) == goal {
            return Some(d);
        }
        for (dx, dy) in [(1i32, 0i32), (-1, 0), (0, 1), (0, -1)] {
            let nx = x as i32 + dx;
            let ny = y as i32 + dy;
            if nx >= 0 && ny >= 0 && (nx as usize) < w && (ny as usize) < h {
                let (ux, uy) = (nx as usize, ny as usize);
                if !visited[uy][ux] && !grid[uy][ux] {
                    visited[uy][ux] = true;
                    q.push_back((ux, uy, d + 1));
                }
            }
        }
    }
    None
}

fn render_grid(grid: &[Vec<bool>], start: (usize, usize), goal: (usize, usize), out: &Path) -> Result<(), String> {
    let cell = 12i32;
    let h = grid.len();
    let w = grid[0].len();
    let mut c = RgbCanvas::new(w * cell as usize, h * cell as usize, [12, 18, 30]);
    for y in 0..h {
        for x in 0..w {
            if grid[y][x] {
                c.fill_rect(x as i32 * cell, y as i32 * cell, cell - 1, cell - 1, [71, 85, 105]);
            }
        }
    }
    c.fill_circle(start.0 as i32 * cell + cell / 2, start.1 as i32 * cell + cell / 2, 4, [56, 189, 248]);
    c.fill_circle(goal.0 as i32 * cell + cell / 2, goal.1 as i32 * cell + cell / 2, 4, [52, 211, 153]);
    c.save_png(out)
}

pub fn generate_spatial_scenes(
    out_dir: &Path,
    per_tier: usize,
    rng: &mut Rng,
) -> Result<Vec<CurriculumRecord>, String> {
    let scene_dir = out_dir.join("assets").join("scenes");
    let img_dir = out_dir.join("assets").join("images");
    fs::create_dir_all(&scene_dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(&img_dir).map_err(|e| e.to_string())?;
    let mut recs = Vec::new();

    // T1: single object with position word
    let corners = [
        ((0usize, 0usize), "top-left corner"),
        ((5, 0), "top-right corner"),
        ((0, 5), "bottom-left corner"),
        ((5, 5), "bottom-right corner"),
    ];
    for i in 0..per_tier {
        let grid = vec![vec![false; 6]; 6];
        let (pos, label) = corners[i % corners.len()];
        let img_name = format!("sp_t1_{i}.png");
        render_grid(&grid, pos, pos, &img_dir.join(&img_name))?;
        let json_name = format!("sp_t1_{i}.json");
        fs::write(
            scene_dir.join(&json_name),
            format!("{{\"grid\":[6,6],\"entities\":[{{\"type\":\"ball\",\"pos\":[{},{}]}}]}}", pos.0, pos.1),
        )
        .map_err(|e| e.to_string())?;
        recs.push(CurriculumRecord {
            id: format!("sp_t1_{i}"),
            tier: 1,
            domain: "spatial".to_string(),
            modality: "scene_text".to_string(),
            group_id: Some("num_1".to_string()),
            text: format!("The ball is in the {label} of the 6x6 grid at ({}, {}).", pos.0, pos.1),
            asset: Some(format!("assets/scenes/{json_name}")),
            content_tag: "json/t13_scene/utf8".to_string(),
            source: "curriculum_v0a3::spatial_gen".to_string(),
        });
    }

    // T2: 2-4 objects & relations
    for i in 0..per_tier {
        let x1 = (rng.next_u64() % 3) as usize;
        let x2 = x1 + 2;
        let y = (rng.next_u64() % 6) as usize;
        let grid = vec![vec![false; 6]; 6];
        let img_name = format!("sp_t2_{i}.png");
        render_grid(&grid, (x1, y), (x2, y), &img_dir.join(&img_name))?;
        recs.push(CurriculumRecord {
            id: format!("sp_t2_{i}"),
            tier: 2,
            domain: "spatial".to_string(),
            modality: "scene_text".to_string(),
            group_id: None,
            text: format!("Start marker at ({x1},{y}) is left of goal marker at ({x2},{y}). Distance is {} tiles.", x2 - x1),
            asset: Some(format!("assets/images/{img_name}")),
            content_tag: "plain_text/spatial_qa/utf8".to_string(),
            source: "curriculum_v0a3::spatial_gen".to_string(),
        });
    }

    // T3: room with wall & doorway, BFS shortest path
    for i in 0..per_tier {
        let mut grid = vec![vec![false; 8]; 8];
        let door_y = (i % 6) + 1;
        for y in 0..8 {
            if y != door_y {
                grid[y][4] = true;
            }
        }
        let d = bfs_shortest_path(&grid, (1, 1), (6, 6)).unwrap_or(0);
        let img_name = format!("sp_t3_{i}.png");
        render_grid(&grid, (1, 1), (6, 6), &img_dir.join(&img_name))?;
        recs.push(CurriculumRecord {
            id: format!("sp_t3_{i}"),
            tier: 3,
            domain: "spatial".to_string(),
            modality: "scene_text".to_string(),
            group_id: None,
            text: format!("Two rooms separated by wall x=4 with doorway at (4,{door_y}). Shortest path from (1,1) to (6,6) is {d} steps."),
            asset: Some(format!("assets/images/{img_name}")),
            content_tag: "plain_text/spatial_qa/utf8".to_string(),
            source: "curriculum_v0a3::spatial_gen".to_string(),
        });
    }

    // T4: door open vs closed cause-and-effect
    for i in 0..per_tier {
        let mut grid = vec![vec![false; 8]; 8];
        for y in 0..7 {
            grid[y][4] = true;
        }
        let open_d = bfs_shortest_path(&grid, (1, 1), (6, 1)).unwrap_or(0);
        grid[7][4] = true;
        let closed_d = bfs_shortest_path(&grid, (1, 1), (6, 1));
        let ans = match closed_d {
            Some(v) => format!("{v} steps"),
            None => "unreachable".to_string(),
        };
        recs.push(CurriculumRecord {
            id: format!("sp_t4_{i}"),
            tier: 4,
            domain: "spatial".to_string(),
            modality: "scene_text".to_string(),
            group_id: None,
            text: format!(
                "Multi-room cause & effect: with doorway (4,7) open, path length from (1,1) to (6,1) is {open_d} steps. If the door closes, the path becomes {ans}."
            ),
            asset: None,
            content_tag: "plain_text/spatial_qa/utf8".to_string(),
            source: "curriculum_v0a3::spatial_gen".to_string(),
        });
    }

    Ok(recs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bfs_routes_around_wall() {
        let mut grid = vec![vec![false; 5]; 5];
        for y in 0..4 {
            grid[y][2] = true;
        }
        let d = bfs_shortest_path(&grid, (1, 0), (3, 0)).unwrap();
        assert_eq!(d, 10);
    }
}
