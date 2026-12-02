//! Bounded ground navigation for CPU walks. Search scratch is local to a decision. A walk stores only its
//! next waypoint; reaching it searches again from the bot's actual position.
//! spec: docs/specs/game/cpu-players.md#ground-navigation

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::{ArmorDef, ContentPack, MapDef};
use botzin_game_schema::state::{BotState, MatchState};

use crate::damage_model::WorldBox;
use crate::world::WorldQuery;

use super::search::flat_distance;

/// Ground, kill volumes and the moving bot's own step and slope limits.
pub(super) struct Ground<'a> {
    /// Static collision scene.
    world: &'a dyn WorldQuery,
    /// Mission bounds and triggers.
    map: &'a MapDef,
    /// Bot collision dimensions.
    armor: &'a ArmorDef,
    /// Minimum upward normal for running.
    run_cos: f32,
}

/// A reached grid point and the first step of the path that got there.
#[derive(Clone, Copy)]
struct Node {
    /// Horizontal grid offsets relative to this search's start.
    cell: [i16; 2],
    /// Reachable floor point.
    point: Vec3,
    /// First waypoint on this route.
    first: Vec3,
    /// Distance walked to here.
    cost: f32,
    /// Whether its neighbours have been visited.
    closed: bool,
}

impl<'a> Ground<'a> {
    /// Reads the same armor and world used by player movement.
    pub(super) fn new(
        content: &'a ContentPack,
        state: &'a MatchState,
        world: &'a dyn WorldQuery,
        bot: &BotState,
    ) -> Option<Self> {
        let armor = &content.bots.get(&bot.def_id)?.armor;
        Some(Self {
            world,
            armor,
            map: content.maps.get(&state.map_id)?,
            run_cos: world.surface_cosines(armor)[0],
        })
    }

    /// Finds a walkable floor near the previous foot height. Downward casts include static platforms and
    /// distinguish their individual levels. Moving the whole bot into a kill trigger is unsafe.
    fn floor(&self, previous: Vec3, x: f32, y: f32) -> Option<Vec3> {
        let up = self.armor.max_step_height.max(0.0) + 0.05;
        let hit = self
            .world
            .cast_hit([x, y, previous[2] + up], [x, y, previous[2] - up])?;
        let foot = hit.point;
        if hit.normal[2] < self.run_cos || !self.world.inside_mission_area(foot) {
            return None;
        }
        let body = WorldBox::player(foot, self.armor.bounding_box);
        crate::hazard::killing_volume_cached(self.map, self.world.kill_boxes(), &body)
            .is_none()
            .then_some(foot)
    }

    /// Tests the swept line in short increments and checks obstacles above step height.
    pub(super) fn segment(&self, from: Vec3, to: Vec3) -> Option<Vec3> {
        let length = flat_distance(from, to);
        let stride =
            (self.armor.bounding_box[0].min(self.armor.bounding_box[1]) * 0.5).clamp(0.25, 1.0);
        let samples = (length / stride).ceil().max(1.0);
        if !samples.is_finite() || samples > 512.0 {
            return None;
        }
        let mut previous = from;
        let mut step = 0.0;
        while step < samples {
            step += 1.0;
            let t = step / samples;
            let next = self.floor(
                previous,
                from[0] + (to[0] - from[0]) * t,
                from[1] + (to[1] - from[1]) * t,
            )?;
            let high = previous[2].max(next[2]) + self.armor.max_step_height + 0.05;
            if length > 0.0
                && self
                    .world
                    .cast_hit([previous[0], previous[1], high], [next[0], next[1], high])
                    .is_some()
            {
                return None;
            }
            previous = next;
        }
        Some(previous)
    }

    /// Returns the next waypoint and route length. Try line of sight first, then A* on a four-neighbour grid.
    /// A fixed node budget bounds blocked-goal work. Stable neighbour order resolves ties on every peer.
    pub(super) fn route(&self, from: Vec3, to: Vec3) -> Option<(Vec3, f32)> {
        const SPACING: f32 = 4.0;
        const CAPACITY: usize = 96;
        if self.segment(from, to).is_some() {
            return Some((to, flat_distance(from, to)));
        }
        let start = Node {
            cell: [0, 0],
            point: from,
            first: from,
            cost: 0.0,
            closed: false,
        };
        let mut nodes = [start; CAPACITY];
        let mut count = 1;
        loop {
            let (index, node) = nodes
                .get(..count)?
                .iter()
                .copied()
                .enumerate()
                .filter(|(_, n)| !n.closed)
                .min_by(|(_, a), (_, b)| {
                    (a.cost + flat_distance(a.point, to))
                        .total_cmp(&(b.cost + flat_distance(b.point, to)))
                })?;
            nodes.get_mut(index)?.closed = true;
            if index != 0 && self.segment(node.point, to).is_some() {
                return Some((node.first, node.cost + flat_distance(node.point, to)));
            }
            for [dx, dy] in [[1, 0], [0, 1], [-1, 0], [0, -1]] {
                let cell = [node.cell[0] + dx, node.cell[1] + dy];
                let cost = node.cost + SPACING;
                let slot = nodes
                    .get(..count)?
                    .iter()
                    .position(|n| n.cell == cell)
                    .unwrap_or(count);
                if slot == CAPACITY || (slot < count && nodes.get(slot)?.cost <= cost) {
                    continue;
                }
                let next = [
                    from[0] + f32::from(cell[0]) * SPACING,
                    from[1] + f32::from(cell[1]) * SPACING,
                    node.point[2],
                ];
                if let Some(point) = self.segment(node.point, next) {
                    *nodes.get_mut(slot)? = Node {
                        cell,
                        point,
                        first: if index == 0 { point } else { node.first },
                        cost,
                        closed: false,
                    };
                    if slot == count {
                        count += 1;
                    }
                }
            }
        }
    }
}
