//! Projects: ordered stages, each holding an ordered list of todo ids. A project task is an ordinary
//! todo; membership lives only here, and a todo sits in at most one stage of at most one project.
use super::{check_off, clean, matches_for, new_id, ChangeKind, Data, Match, Store, Todo};
use crate::remote::{ExtractedTodo, ProjectDraft};
use chrono::{DateTime, Local, Utc};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CheckItem {
    pub id: String,
    pub text: String,
    #[serde(default)]
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Note {
    pub id: String,
    pub at: DateTime<Utc>,
    pub text: String,
    #[serde(default)]
    pub edited_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub deleted: bool,
}

/// The todos of a stage are the work between it and the next stage, in display order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Stage {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub todo_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub created_at: DateTime<Utc>,
    #[serde(default)]
    pub stages: Vec<Stage>,
    #[serde(default)]
    pub notes: Vec<Note>,
    /// The document the project was drafted from. Absent on projects made by hand, and left out of the
    /// saved file then so older stores round-trip unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<SourceDoc>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SourceDoc {
    /// As the user named it.
    pub filename: String,
    /// Path of the kept copy, relative to the data dir.
    pub stored_as: String,
    pub added_at: DateTime<Utc>,
}

/// Why a project or record request was turned down; the text is shown to the user as is.
#[derive(Debug, PartialEq)]
pub enum Refused {
    Missing(&'static str),
    Invalid(&'static str),
    Conflict(&'static str),
}

type Outcome<T> = std::io::Result<Result<T, Refused>>;

#[derive(Debug, Default, Deserialize)]
pub struct CheckPatch {
    pub text: Option<String>,
    pub done: Option<bool>,
}

/// (project, stage, position) of a todo, when it belongs to a project.
fn locate(d: &Data, todo_id: &str) -> Option<(usize, usize, usize)> {
    d.projects.iter().enumerate().find_map(|(pi, p)| {
        p.stages.iter().enumerate().find_map(|(si, s)| s.todo_ids.iter().position(|t| t == todo_id).map(|i| (pi, si, i)))
    })
}

/// Drops a todo id from every stage, as when the todo itself is deleted.
pub(super) fn forget(d: &mut Data, todo_id: &str) {
    for s in d.projects.iter_mut().flat_map(|p| p.stages.iter_mut()) {
        s.todo_ids.retain(|t| t != todo_id);
    }
}

fn project_at(d: &Data, id: &str) -> Result<usize, Refused> {
    d.projects.iter().position(|p| p.id == id).ok_or(Refused::Missing("없는 프로젝트"))
}

fn stage_at(p: &Project, id: &str) -> Result<usize, Refused> {
    p.stages.iter().position(|s| s.id == id).ok_or(Refused::Missing("없는 단계"))
}

fn todo_mut<'a>(d: &'a mut Data, id: &str) -> Result<&'a mut Todo, Refused> {
    d.todos.iter_mut().find(|t| t.id == id).ok_or(Refused::Missing("없는 할일"))
}

fn named(s: &str, empty: &'static str) -> Result<String, Refused> {
    clean(Some(s.to_string())).ok_or(Refused::Invalid(empty))
}

/// Puts the todo at `index` (clamped) of stage `si` in project `pi`, taking it out of wherever it was.
/// Logs where it went unless it only changed order within its stage.
fn place_in(d: &mut Data, pi: usize, si: usize, todo_id: &str, index: usize) {
    let from = locate(d, todo_id);
    if let Some((fp, fs, fi)) = from {
        d.projects[fp].stages[fs].todo_ids.remove(fi);
    }
    let ids = &mut d.projects[pi].stages[si].todo_ids;
    ids.insert(index.min(ids.len()), todo_id.to_string());

    let name = |d: &Data, p: usize| d.projects[p].name.clone();
    let stage = |d: &Data, p: usize, s: usize| d.projects[p].stages[s].name.clone();
    let entries = match from {
        None => vec![ChangeKind::ProjectLinked { project: name(d, pi), stage: stage(d, pi, si) }],
        Some((fp, ..)) if fp != pi => vec![ChangeKind::ProjectUnlinked { project: name(d, fp) }, ChangeKind::ProjectLinked { project: name(d, pi), stage: stage(d, pi, si) }],
        Some((_, fs, _)) if fs != si => vec![ChangeKind::StageMoved { project: name(d, pi), from: stage(d, pi, fs), to: stage(d, pi, si) }],
        Some(_) => vec![],
    };
    let now = Utc::now();
    if let Some(t) = d.todos.iter_mut().find(|t| t.id == todo_id) {
        for kind in entries {
            t.log(now, kind);
        }
    }
}

fn unlink_all(d: &mut Data, pi: usize, ids: Vec<String>) {
    let project = d.projects[pi].name.clone();
    let now = Utc::now();
    for id in ids {
        if let Some(t) = d.todos.iter_mut().find(|t| t.id == id) {
            t.log(now, ChangeKind::ProjectUnlinked { project: project.clone() });
        }
    }
}

impl Store {
    /// Blank stage names are skipped. With `todo_id`, that todo becomes the first task of the first stage.
    pub fn create_project(&self, name: &str, stages: Vec<String>, todo_id: Option<String>) -> Outcome<Project> {
        let name = match named(name, "프로젝트 이름을 입력하세요") {
            Ok(n) => n,
            Err(e) => return Ok(Err(e)),
        };
        let stages: Vec<Stage> = stages.into_iter().filter_map(|s| clean(Some(s))).map(|name| Stage { id: new_id(), name, todo_ids: Vec::new() }).collect();
        if todo_id.is_some() && stages.is_empty() {
            return Ok(Err(Refused::Invalid("단계를 하나 이상 입력하세요")));
        }
        self.mutate(|d| {
            if let Some(t) = &todo_id {
                todo_mut(d, t)?;
            }
            d.projects.push(Project { id: new_id(), name, created_at: Utc::now(), stages, notes: Vec::new(), source: None });
            let pi = d.projects.len() - 1;
            if let Some(t) = &todo_id {
                place_in(d, pi, 0, t, 0);
            }
            Ok(d.projects[pi].clone())
        })
    }

    /// The whole confirmed draft in one write: the project, its stages and every task as an ordinary todo,
    /// or nothing when any part is refused.
    pub fn import_project(&self, id: String, draft: &ProjectDraft, source: SourceDoc) -> Outcome<Project> {
        let checked = || -> Result<_, Refused> {
            let name = named(&draft.name, "프로젝트 이름을 입력하세요")?;
            let mut stages = Vec::new();
            for s in &draft.stages {
                let mut todos = Vec::new();
                for t in &s.tasks {
                    let title = named(&t.title, "업무내용은 비울 수 없습니다")?;
                    todos.push((Todo::new("", title.clone(), ExtractedTodo { title, due: t.due, detail: t.detail.clone(), ..Default::default() }), t.done.then_some(t.due)));
                }
                stages.push((named(&s.name, "단계 이름을 입력하세요")?, todos));
            }
            Ok((name, stages))
        };
        let (name, stages) = match checked() {
            Ok(v) => v,
            Err(e) => return Ok(Err(e)),
        };
        self.mutate(|d| {
            let empty = stages.iter().map(|(name, _)| Stage { id: new_id(), name: name.clone(), todo_ids: Vec::new() }).collect();
            d.projects.push(Project { id, name, created_at: Utc::now(), stages: empty, notes: Vec::new(), source: Some(source) });
            let pi = d.projects.len() - 1;
            for (si, (_, todos)) in stages.into_iter().enumerate() {
                for (t, done) in todos {
                    let tid = t.id.clone();
                    d.todos.push(t);
                    place_in(d, pi, si, &tid, usize::MAX);
                    if let Some(due) = done {
                        let at = due.and_then(|day| day.and_hms_opt(12, 0, 0)?.and_local_timezone(Local).earliest()).map_or_else(Utc::now, |t| t.with_timezone(&Utc));
                        check_off(d, d.todos.len() - 1, at);
                    }
                }
            }
            Ok(d.projects[pi].clone())
        })
    }

    pub fn rename_project(&self, id: &str, name: &str) -> Outcome<()> {
        let name = match named(name, "프로젝트 이름을 입력하세요") {
            Ok(n) => n,
            Err(e) => return Ok(Err(e)),
        };
        self.mutate(|d| {
            let pi = project_at(d, id)?;
            d.projects[pi].name = name;
            Ok(())
        })
    }

    /// The project goes; its todos stay in the todo list and calendar, each logged as unlinked.
    pub fn delete_project(&self, id: &str) -> Outcome<()> {
        self.mutate(|d| {
            let pi = project_at(d, id)?;
            let ids = d.projects[pi].stages.iter().flat_map(|s| s.todo_ids.clone()).collect();
            unlink_all(d, pi, ids);
            d.projects.remove(pi);
            Ok(())
        })
    }

    /// Appended unless `index` says where.
    pub fn add_stage(&self, project_id: &str, name: &str, index: Option<usize>) -> Outcome<Stage> {
        let name = match named(name, "단계 이름을 입력하세요") {
            Ok(n) => n,
            Err(e) => return Ok(Err(e)),
        };
        self.mutate(|d| {
            let pi = project_at(d, project_id)?;
            let p = &mut d.projects[pi];
            let stage = Stage { id: new_id(), name, todo_ids: Vec::new() };
            p.stages.insert(index.unwrap_or(usize::MAX).min(p.stages.len()), stage.clone());
            Ok(stage)
        })
    }

    /// Renames and/or moves a stage to `index` (clamped). Its todos go with it.
    pub fn edit_stage(&self, project_id: &str, stage_id: &str, name: Option<String>, index: Option<usize>) -> Outcome<()> {
        let name = match name.map(|n| named(&n, "단계 이름을 입력하세요")).transpose() {
            Ok(n) => n,
            Err(e) => return Ok(Err(e)),
        };
        self.mutate(|d| {
            let pi = project_at(d, project_id)?;
            let p = &mut d.projects[pi];
            let si = stage_at(p, stage_id)?;
            if let Some(name) = name {
                p.stages[si].name = name;
            }
            if let Some(i) = index {
                let s = p.stages.remove(si);
                p.stages.insert(i.min(p.stages.len()), s);
            }
            Ok(())
        })
    }

    /// A stage that still holds todos is deleted only together with where they go: `move_to`, another
    /// stage of the same project, gets them appended in their order.
    pub fn delete_stage(&self, project_id: &str, stage_id: &str, move_to: Option<&str>) -> Outcome<()> {
        self.mutate(|d| {
            let pi = project_at(d, project_id)?;
            let si = stage_at(&d.projects[pi], stage_id)?;
            let ids = d.projects[pi].stages[si].todo_ids.clone();
            if !ids.is_empty() {
                let Some(to) = move_to else { return Err(Refused::Conflict("업무가 있는 단계입니다. 업무를 옮길 단계를 고른 뒤 지우세요.")) };
                if to == stage_id {
                    return Err(Refused::Invalid("지우는 단계로는 옮길 수 없습니다"));
                }
                let ti = stage_at(&d.projects[pi], to)?;
                for id in &ids {
                    place_in(d, pi, ti, id, usize::MAX);
                }
            }
            d.projects[pi].stages.remove(si);
            Ok(())
        })
    }

    /// Links the todo into this stage at `index`, or moves it there from wherever it was (another stage,
    /// another project). Placing it where it already is changes nothing.
    pub fn place(&self, project_id: &str, todo_id: &str, stage_id: &str, index: usize) -> Outcome<()> {
        self.mutate(|d| {
            todo_mut(d, todo_id)?;
            let pi = project_at(d, project_id)?;
            let si = stage_at(&d.projects[pi], stage_id)?;
            place_in(d, pi, si, todo_id, index);
            Ok(())
        })
    }

    /// Takes the todo out of the project and keeps everything else. A todo not in it is left alone.
    pub fn unlink(&self, project_id: &str, todo_id: &str) -> Outcome<()> {
        self.mutate(|d| {
            let pi = project_at(d, project_id)?;
            if matches!(locate(d, todo_id), Some((p, ..)) if p == pi) {
                forget(d, todo_id);
                unlink_all(d, pi, vec![todo_id.to_string()]);
            }
            Ok(())
        })
    }

    /// A new todo placed straight into a stage. It is never held for duplicate review (the user typed it
    /// at this spot); listed todos it resembles come back beside it so the user can check.
    pub fn add_to_stage(&self, project_id: &str, stage_id: &str, index: Option<usize>, item: ExtractedTodo, priority: u8) -> Outcome<(Todo, Vec<Match>)> {
        let Some(title) = clean(Some(item.title.clone())) else { return Ok(Err(Refused::Invalid("업무내용은 비울 수 없습니다"))) };
        let todo = Todo { priority, ..Todo::new("", title, item) };
        self.mutate(|d| {
            let pi = project_at(d, project_id)?;
            let si = stage_at(&d.projects[pi], stage_id)?;
            let matches = matches_for(&todo, &d.todos);
            d.todos.push(todo.clone());
            place_in(d, pi, si, &todo.id, index.unwrap_or(usize::MAX));
            Ok((d.todos.last().unwrap().clone(), matches))
        })
    }

    pub fn add_check(&self, todo_id: &str, text: &str) -> Outcome<CheckItem> {
        let text = match named(text, "내용을 입력하세요") {
            Ok(t) => t,
            Err(e) => return Ok(Err(e)),
        };
        self.mutate(|d| {
            let t = todo_mut(d, todo_id)?;
            let item = CheckItem { id: new_id(), text: text.clone(), done: false };
            t.checklist.push(item.clone());
            t.log(Utc::now(), ChangeKind::ChecklistAdded { text });
            Ok(item)
        })
    }

    /// Logs a check or uncheck; rewording is logged as an edit of the checklist.
    pub fn edit_check(&self, todo_id: &str, item_id: &str, p: CheckPatch) -> Outcome<()> {
        let text = match p.text.map(|t| named(&t, "내용을 입력하세요")).transpose() {
            Ok(t) => t,
            Err(e) => return Ok(Err(e)),
        };
        self.mutate(|d| {
            let t = todo_mut(d, todo_id)?;
            let i = t.checklist.iter().position(|c| c.id == item_id).ok_or(Refused::Missing("없는 세부 항목"))?;
            let now = Utc::now();
            if let Some(text) = text.filter(|x| *x != t.checklist[i].text) {
                let before = std::mem::replace(&mut t.checklist[i].text, text.clone());
                t.log(now, ChangeKind::Edited { field: "checklist".into(), before: Some(before), after: Some(text) });
            }
            if let Some(done) = p.done.filter(|x| *x != t.checklist[i].done) {
                t.checklist[i].done = done;
                let text = t.checklist[i].text.clone();
                t.log(now, ChangeKind::ChecklistChecked { text, done });
            }
            Ok(())
        })
    }

    /// Removing an item that is already gone is not an error.
    pub fn remove_check(&self, todo_id: &str, item_id: &str) -> Outcome<()> {
        self.mutate(|d| {
            let t = todo_mut(d, todo_id)?;
            if let Some(i) = t.checklist.iter().position(|c| c.id == item_id) {
                let item = t.checklist.remove(i);
                t.log(Utc::now(), ChangeKind::ChecklistRemoved { text: item.text });
            }
            Ok(())
        })
    }

    pub fn add_note(&self, todo_id: &str, text: &str) -> Outcome<Note> {
        let text = text.trim().to_string();
        if text.is_empty() {
            return Ok(Err(Refused::Invalid("내용을 입력하세요")));
        }
        self.mutate(|d| {
            let t = todo_mut(d, todo_id)?;
            let note = Note { id: new_id(), at: Utc::now(), text, edited_at: None, deleted: false };
            t.notes.push(note.clone());
            t.updated_at = Some(note.at);
            Ok(note)
        })
    }

    pub fn edit_note(&self, todo_id: &str, note_id: &str, text: &str) -> Outcome<()> {
        let text = text.trim().to_string();
        if text.is_empty() {
            return Ok(Err(Refused::Invalid("내용을 입력하세요. 지우려면 삭제를 누르세요.")));
        }
        self.mutate(|d| {
            let t = todo_mut(d, todo_id)?;
            let n = t.notes.iter_mut().find(|n| n.id == note_id && !n.deleted).ok_or(Refused::Missing("없는 댓글"))?;
            if n.text == text {
                return Ok(());
            }
            let now = Utc::now();
            let before = std::mem::replace(&mut n.text, text);
            n.edited_at = Some(now);
            t.log(now, ChangeKind::NoteEdited { note_id: note_id.into(), before });
            Ok(())
        })
    }

    /// Hides the note and logs it; its text stays in the store.
    pub fn delete_note(&self, todo_id: &str, note_id: &str) -> Outcome<()> {
        self.mutate(|d| {
            let t = todo_mut(d, todo_id)?;
            let n = t.notes.iter_mut().find(|n| n.id == note_id).ok_or(Refused::Missing("없는 댓글"))?;
            if !n.deleted {
                n.deleted = true;
                t.log(Utc::now(), ChangeKind::NoteDeleted { note_id: note_id.into() });
            }
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::{Added, Repeat, TodoPatch};
    use super::*;
    use std::path::PathBuf;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("ct-proj-{}", new_id()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn todo(s: &Store, title: &str) -> String {
        match s.add_todo(ExtractedTodo { title: title.into(), ..Default::default() }, 0, None, None).unwrap() {
            Some(Added::Todo(t)) => t.id,
            _ => panic!("expected {title} to be added"),
        }
    }

    fn ok<T>(r: Outcome<T>) -> T {
        r.unwrap().unwrap()
    }

    fn get(s: &Store, id: &str) -> Todo {
        s.snapshot().todos.into_iter().find(|t| t.id == id).unwrap()
    }

    fn kinds(s: &Store, id: &str) -> Vec<ChangeKind> {
        get(s, id).history.into_iter().map(|c| c.kind).collect()
    }

    /// Titles per stage name, in display order.
    fn layout(s: &Store, project_id: &str) -> Vec<(String, Vec<String>)> {
        let d = s.snapshot();
        let p = d.projects.iter().find(|p| p.id == project_id).unwrap();
        let title = |id: &String| d.todos.iter().find(|t| &t.id == id).unwrap().title.clone();
        p.stages.iter().map(|st| (st.name.clone(), st.todo_ids.iter().map(title).collect())).collect()
    }

    fn row(stage: &str, titles: &[&str]) -> (String, Vec<String>) {
        (stage.into(), titles.iter().map(|t| t.to_string()).collect())
    }

    fn stages(names: &[&str]) -> Vec<String> {
        names.iter().map(|n| n.to_string()).collect()
    }

    #[test]
    fn placing_links_moves_and_reorders_one_todo_without_copying_it() {
        let s = Store::open(&tmp()).unwrap();
        let p = ok(s.create_project("브릿지교과목", stages(&["신청서 접수", " ", "심사"]), None));
        let [recv, review] = [&p.stages[0].id, &p.stages[1].id];
        let (a, b, c) = (todo(&s, "심사 일정 조율"), todo(&s, "심사위원 구성"), todo(&s, "심사지 작성"));
        for id in [&a, &b, &c] {
            ok(s.place(&p.id, id, recv, 99));
        }
        assert_eq!(layout(&s, &p.id), vec![row("신청서 접수", &["심사 일정 조율", "심사위원 구성", "심사지 작성"]), row("심사", &[])], "blank stage names are skipped");

        ok(s.place(&p.id, &c, recv, 0));
        assert_eq!(layout(&s, &p.id)[0], row("신청서 접수", &["심사지 작성", "심사 일정 조율", "심사위원 구성"]));
        ok(s.place(&p.id, &a, review, 0));
        ok(s.place(&p.id, &a, review, 0));
        assert_eq!(layout(&s, &p.id), vec![row("신청서 접수", &["심사지 작성", "심사위원 구성"]), row("심사", &["심사 일정 조율"])]);
        assert_eq!(s.snapshot().todos.len(), 3, "moving never copies");

        let linked = ChangeKind::ProjectLinked { project: "브릿지교과목".into(), stage: "신청서 접수".into() };
        assert_eq!(kinds(&s, &c), vec![linked.clone()], "reordering within a stage logs nothing");
        assert_eq!(kinds(&s, &a), vec![linked, ChangeKind::StageMoved { project: "브릿지교과목".into(), from: "신청서 접수".into(), to: "심사".into() }], "placing it where it is logs nothing");

        assert_eq!(s.place(&p.id, "nope", review, 0).unwrap(), Err(Refused::Missing("없는 할일")));
        assert_eq!(s.place(&p.id, &a, "nope", 0).unwrap(), Err(Refused::Missing("없는 단계")));
    }

    #[test]
    fn a_todo_belongs_to_one_project_at_most() {
        let s = Store::open(&tmp()).unwrap();
        let one = ok(s.create_project("OMD", stages(&["준비"]), None));
        let two = ok(s.create_project("브릿지", stages(&["계획"]), None));
        let t = todo(&s, "공문 발송");
        ok(s.place(&one.id, &t, &one.stages[0].id, 0));
        ok(s.place(&two.id, &t, &two.stages[0].id, 0));
        assert_eq!((layout(&s, &one.id), layout(&s, &two.id)), (vec![row("준비", &[])], vec![row("계획", &["공문 발송"])]));
        assert_eq!(kinds(&s, &t)[1..], [ChangeKind::ProjectUnlinked { project: "OMD".into() }, ChangeKind::ProjectLinked { project: "브릿지".into(), stage: "계획".into() }]);

        ok(s.unlink(&one.id, &t));
        assert_eq!(layout(&s, &two.id), vec![row("계획", &["공문 발송"])], "unlinking from a project it is not in leaves it");
        ok(s.unlink(&two.id, &t));
        ok(s.unlink(&two.id, &t));
        assert_eq!(layout(&s, &two.id), vec![row("계획", &[])]);
        assert_eq!(kinds(&s, &t).last(), Some(&ChangeKind::ProjectUnlinked { project: "브릿지".into() }));
        assert_eq!(kinds(&s, &t).len(), 4, "unlinking twice logs once");
        assert!(s.snapshot().todos.iter().any(|x| x.id == t), "unlinking keeps the todo");
    }

    #[test]
    fn history_keeps_the_names_used_at_the_time() {
        let s = Store::open(&tmp()).unwrap();
        let p = ok(s.create_project("브릿지", stages(&["접수", "심사"]), None));
        let t = todo(&s, "심사지 작성");
        ok(s.place(&p.id, &t, &p.stages[0].id, 0));
        ok(s.edit_stage(&p.id, &p.stages[0].id, Some("신청서 접수".into()), None));
        ok(s.rename_project(&p.id, "2026 브릿지"));
        assert_eq!(kinds(&s, &t), vec![ChangeKind::ProjectLinked { project: "브릿지".into(), stage: "접수".into() }]);
        ok(s.place(&p.id, &t, &p.stages[1].id, 0));
        assert_eq!(kinds(&s, &t)[1], ChangeKind::StageMoved { project: "2026 브릿지".into(), from: "신청서 접수".into(), to: "심사".into() });
    }

    #[test]
    fn stages_reorder_and_a_stage_with_work_needs_somewhere_to_send_it() {
        let s = Store::open(&tmp()).unwrap();
        let p = ok(s.create_project("브릿지", stages(&["계획", "접수", "심사"]), None));
        let ids: Vec<_> = p.stages.iter().map(|x| x.id.clone()).collect();
        let (a, b, c) = (todo(&s, "공고문 작성"), todo(&s, "접수 안내"), todo(&s, "심사위원 구성"));
        ok(s.place(&p.id, &a, &ids[0], 0));
        ok(s.place(&p.id, &b, &ids[1], 0));
        ok(s.place(&p.id, &c, &ids[2], 0));

        ok(s.edit_stage(&p.id, &ids[2], None, Some(0)));
        assert_eq!(layout(&s, &p.id).iter().map(|r| r.0.as_str()).collect::<Vec<_>>(), ["심사", "계획", "접수"], "the stage moves with its work");
        let added = ok(s.add_stage(&p.id, "결과 안내", Some(1)));
        assert_eq!(layout(&s, &p.id)[1], row("결과 안내", &[]));

        assert!(matches!(s.delete_stage(&p.id, &ids[1], None).unwrap(), Err(Refused::Conflict(_))));
        assert_eq!(layout(&s, &p.id).len(), 4, "refused delete changes nothing");
        assert!(matches!(s.delete_stage(&p.id, &ids[1], Some(&ids[1])).unwrap(), Err(Refused::Invalid(_))));
        ok(s.delete_stage(&p.id, &ids[1], Some(&ids[0])));
        assert_eq!(layout(&s, &p.id), vec![row("심사", &["심사위원 구성"]), row("결과 안내", &[]), row("계획", &["공고문 작성", "접수 안내"])]);
        assert_eq!(kinds(&s, &b).last(), Some(&ChangeKind::StageMoved { project: "브릿지".into(), from: "접수".into(), to: "계획".into() }));
        ok(s.delete_stage(&p.id, &added.id, None));
        assert_eq!(layout(&s, &p.id).len(), 2, "an empty stage goes without asking");
    }

    #[test]
    fn deleting_a_project_only_unlinks_and_deleting_a_todo_leaves_no_dangling_id() {
        let dir = tmp();
        let s = Store::open(&dir).unwrap();
        let p = ok(s.create_project("브릿지", stages(&["계획"]), None));
        let (a, b) = (todo(&s, "공고문 작성"), todo(&s, "접수 안내"));
        ok(s.place(&p.id, &a, &p.stages[0].id, 0));
        ok(s.place(&p.id, &b, &p.stages[0].id, 1));
        assert!(s.delete_todo(&a).unwrap());
        assert_eq!(Store::open(&dir).unwrap().snapshot().projects[0].stages[0].todo_ids, vec![b.clone()], "persisted without the deleted todo");

        ok(s.delete_project(&p.id));
        let d = s.snapshot();
        assert!(d.projects.is_empty());
        assert_eq!(d.todos.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), [b.as_str()], "the todo stays in the list");
        assert_eq!(kinds(&s, &b).last(), Some(&ChangeKind::ProjectUnlinked { project: "브릿지".into() }));
        assert_eq!(s.delete_project(&p.id).unwrap(), Err(Refused::Missing("없는 프로젝트")));
    }

    #[test]
    fn a_project_made_from_a_todo_starts_with_that_same_todo() {
        let s = Store::open(&tmp()).unwrap();
        let t = todo(&s, "브릿지교과목 공고");
        assert!(matches!(s.create_project("브릿지", vec![], Some(t.clone())).unwrap(), Err(Refused::Invalid(_))));
        assert!(matches!(s.create_project(" ", stages(&["계획"]), None).unwrap(), Err(Refused::Invalid(_))));
        assert_eq!(s.create_project("x", stages(&["계획"]), Some("nope".into())).unwrap(), Err(Refused::Missing("없는 할일")));
        assert!(s.snapshot().projects.is_empty(), "refused creates leave nothing behind");
        let p = ok(s.create_project("브릿지", stages(&["계획", "접수"]), Some(t.clone())));
        assert_eq!(layout(&s, &p.id), vec![row("계획", &["브릿지교과목 공고"]), row("접수", &[])]);
        assert_eq!(s.snapshot().todos.len(), 1);
    }

    #[test]
    fn adding_in_a_stage_lands_at_the_spot_and_reports_look_alikes_without_holding() {
        let s = Store::open(&tmp()).unwrap();
        let p = ok(s.create_project("브릿지", stages(&["심사"]), None));
        let st = &p.stages[0].id;
        let item = |t: &str| ExtractedTodo { title: t.into(), ..Default::default() };
        let (first, none) = ok(s.add_to_stage(&p.id, st, None, item(" 심사지 작성 "), 2));
        assert!(none.is_empty());
        assert_eq!((first.title.as_str(), first.priority, first.capture_id.as_str()), ("심사지 작성", 2, ""));
        ok(s.add_to_stage(&p.id, st, Some(0), item("심사 일정 조율"), 0));
        let (again, matches) = ok(s.add_to_stage(&p.id, st, Some(1), item("심사지 작성"), 0));
        assert_eq!(matches.iter().map(|m| m.todo_id.as_str()).collect::<Vec<_>>(), [first.id.as_str()]);
        assert_eq!(layout(&s, &p.id), vec![row("심사", &["심사 일정 조율", "심사지 작성", "심사지 작성"])]);
        assert!(s.snapshot().pending.is_empty() && again.id != first.id, "added, not held");
        assert!(matches!(s.add_to_stage(&p.id, st, None, item("  "), 0).unwrap(), Err(Refused::Invalid(_))));
    }

    #[test]
    fn checklist_changes_are_logged_once_each() {
        let s = Store::open(&tmp()).unwrap();
        let t = todo(&s, "심사지 작성");
        let a = ok(s.add_check(&t, " 평가 항목 정리 "));
        let b = ok(s.add_check(&t, "배점 확인"));
        assert!(matches!(s.add_check(&t, " ").unwrap(), Err(Refused::Invalid(_))));
        let check = |done| CheckPatch { text: None, done: Some(done) };
        ok(s.edit_check(&t, &a.id, check(true)));
        ok(s.edit_check(&t, &a.id, check(true)));
        ok(s.edit_check(&t, &b.id, CheckPatch { text: Some("배점 최종 확인".into()), done: None }));
        ok(s.remove_check(&t, &b.id));
        ok(s.remove_check(&t, &b.id));
        let got = get(&s, &t);
        assert_eq!(got.checklist, vec![CheckItem { id: a.id.clone(), text: "평가 항목 정리".into(), done: true }]);
        assert_eq!(
            kinds(&s, &t),
            vec![
                ChangeKind::ChecklistAdded { text: "평가 항목 정리".into() },
                ChangeKind::ChecklistAdded { text: "배점 확인".into() },
                ChangeKind::ChecklistChecked { text: "평가 항목 정리".into(), done: true },
                ChangeKind::Edited { field: "checklist".into(), before: Some("배점 확인".into()), after: Some("배점 최종 확인".into()) },
                ChangeKind::ChecklistRemoved { text: "배점 최종 확인".into() },
            ]
        );
        assert_eq!(s.edit_check(&t, "nope", check(true)).unwrap(), Err(Refused::Missing("없는 세부 항목")));
    }

    #[test]
    fn notes_pile_up_and_edits_and_deletes_keep_the_old_words() {
        let s = Store::open(&tmp()).unwrap();
        let t = todo(&s, "심사 일정 조율");
        let n = ok(s.add_note(&t, " 담당 교수님께 심사 일정 확인 요청 "));
        ok(s.add_note(&t, "위원 3명 참석 가능, 1명 회신 대기"));
        assert!(matches!(s.add_note(&t, "  ").unwrap(), Err(Refused::Invalid(_))));
        assert!(kinds(&s, &t).is_empty(), "a note is its own record, not a history entry");

        ok(s.edit_note(&t, &n.id, "담당 교수님께 심사 일정 확인 요청 (메일)"));
        ok(s.delete_note(&t, &n.id));
        ok(s.delete_note(&t, &n.id));
        assert_eq!(s.edit_note(&t, &n.id, "다시").unwrap(), Err(Refused::Missing("없는 댓글")), "a deleted note is not editable");
        let got = get(&s, &t);
        assert_eq!(got.notes.len(), 2);
        assert!(got.notes[0].deleted && got.notes[0].edited_at.is_some() && got.notes[0].text.ends_with("(메일)"), "{:?}", got.notes[0]);
        assert_eq!(kinds(&s, &t), vec![ChangeKind::NoteEdited { note_id: n.id.clone(), before: "담당 교수님께 심사 일정 확인 요청".into() }, ChangeKind::NoteDeleted { note_id: n.id.clone() }]);
    }

    #[test]
    fn the_next_round_of_a_repeating_todo_gets_a_fresh_checklist_and_no_notes() {
        let s = Store::open(&tmp()).unwrap();
        let t = match s.add_todo(ExtractedTodo { title: "주간 점검".into(), due: chrono::NaiveDate::from_ymd_opt(2026, 11, 6), ..Default::default() }, 0, Some(Repeat::Weekly), None).unwrap() {
            Some(Added::Todo(t)) => t.id,
            _ => unreachable!(),
        };
        let item = ok(s.add_check(&t, "서버 점검"));
        ok(s.edit_check(&t, &item.id, CheckPatch { text: None, done: Some(true) }));
        ok(s.add_note(&t, "이상 없음"));
        s.update_todo(&t, TodoPatch { done: Some(true), ..Default::default() }).unwrap();
        let next = s.snapshot().todos.into_iter().find(|x| x.id != t).unwrap();
        assert_eq!(next.checklist.iter().map(|c| (c.text.as_str(), c.done)).collect::<Vec<_>>(), [("서버 점검", false)]);
        assert!(next.notes.is_empty());
    }

    fn source() -> SourceDoc {
        SourceDoc { filename: "운영 계획.hwpx".into(), stored_as: "projects/p1/운영 계획.hwpx".into(), added_at: Utc::now() }
    }

    fn draft(stages: &[(&str, &[(&str, Option<&str>)])]) -> ProjectDraft {
        use crate::remote::{DraftStage, DraftTask};
        let task = |&(title, due): &(&str, Option<&str>)| DraftTask { title: title.into(), due: due.map(|d| d.parse().unwrap()), detail: None, done: false };
        ProjectDraft { name: "AX브릿지".into(), stages: stages.iter().map(|(name, tasks)| DraftStage { name: name.to_string(), tasks: tasks.iter().map(task).collect() }).collect() }
    }

    #[test]
    fn an_imported_draft_lands_whole_as_ordinary_todos_or_not_at_all() {
        let dir = tmp();
        let s = Store::open(&dir).unwrap();
        let d = draft(&[("예산 계획", &[("예산 계획서 제출", Some("2026-08-31"))]), ("교과목 개발", &[("교과목 개발", None), ("정산 서류 제출", Some("2027-01-15"))]), ("결과 보고", &[])]);
        let p = ok(s.import_project("p1".into(), &d, source()));
        assert_eq!(p.source.as_ref().map(|x| x.stored_as.as_str()), Some("projects/p1/운영 계획.hwpx"));
        assert_eq!(layout(&s, "p1"), vec![row("예산 계획", &["예산 계획서 제출"]), row("교과목 개발", &["교과목 개발", "정산 서류 제출"]), row("결과 보고", &[])]);
        let first = get(&s, &p.stages[0].todo_ids[0]);
        assert_eq!((first.due, first.capture_id.as_str(), first.done), (chrono::NaiveDate::from_ymd_opt(2026, 8, 31), "", false), "an ordinary todo with its due date");
        assert_eq!(Store::open(&dir).unwrap().snapshot().projects, vec![s.snapshot().projects[0].clone()], "persisted with its source");

        let before = s.snapshot();
        let mut blank_task = d.clone();
        blank_task.stages[2].tasks.push(crate::remote::DraftTask { title: " ".into(), ..Default::default() });
        let mut blank_stage = d.clone();
        blank_stage.stages[1].name = "".into();
        let mut blank_name = d.clone();
        blank_name.name = " ".into();
        for bad in [blank_task, blank_stage, blank_name] {
            assert!(matches!(s.import_project("p2".into(), &bad, source()).unwrap(), Err(Refused::Invalid(_))));
        }
        let after = s.snapshot();
        assert_eq!((after.projects.len(), after.todos.len()), (before.projects.len(), before.todos.len()), "a refused import writes no part of itself");
    }

    #[test]
    fn an_imported_done_task_is_born_done_on_its_due_day_with_a_done_entry() {
        use chrono::{Local, NaiveDate};
        let s = Store::open(&tmp()).unwrap();
        let mut d = draft(&[("지난 단계", &[("제출", Some("2026-07-10")), ("마감 없음", None), ("열린 업무", Some("2026-12-31"))])]);
        d.stages[0].tasks[0].done = true;
        d.stages[0].tasks[1].done = true;
        let p = ok(s.import_project("p1".into(), &d, source()));
        let [past, undated, open] = [0, 1, 2].map(|i| get(&s, &p.stages[0].todo_ids[i]));
        assert!(past.done && !open.done);
        assert_eq!(past.done_at.unwrap().with_timezone(&Local).date_naive(), NaiveDate::from_ymd_opt(2026, 7, 10).unwrap(), "done on its due day");
        assert!(undated.done && undated.done_at.is_some(), "no due date: done now");
        assert_eq!(past.history.len(), 2, "linked, then done");
        assert!(matches!(past.history[1].kind, ChangeKind::Done { done_on } if done_on == NaiveDate::from_ymd_opt(2026, 7, 10).unwrap()));
        assert!(open.history.len() == 1 && open.done_at.is_none(), "only the link");
        assert_eq!(s.snapshot().todos.len(), 3, "no repeat round");
        let wire: crate::remote::DraftTask = serde_json::from_str(r#"{"title":"a","due":"2026-01-02"}"#).unwrap();
        assert!(!wire.done, "the AI's wire shape parses without done");
    }

    #[test]
    fn a_store_with_hand_made_projects_round_trips_unchanged() {
        let dir = tmp();
        let old = serde_json::json!({
            "captures": [], "todos": [], "calls": [], "pending": [], "reports": [],
            "projects": [{ "id": "p1", "name": "브릿지", "created_at": "2026-11-20T00:00:00Z", "stages": [{ "id": "s1", "name": "계획", "todo_ids": [] }], "notes": [] }]
        });
        std::fs::write(dir.join("store.json"), serde_json::to_vec_pretty(&old).unwrap()).unwrap();
        assert_eq!(Store::open(&dir).unwrap().snapshot().projects[0].source, None);
        let saved: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.join("store.json")).unwrap()).unwrap();
        assert_eq!(saved["projects"], old["projects"]);
    }

    #[test]
    fn a_store_written_before_projects_round_trips_unchanged() {
        let dir = tmp();
        let old = serde_json::json!({
            "captures": [],
            "todos": [{"id": "t1", "capture_id": "", "title": "보고", "due": "2026-11-05", "sender": null, "method": null, "contact": null, "detail": null,
                       "done": false, "done_at": null, "done_note": null, "priority": 1, "repeat": null, "created_at": "2026-10-01T00:00:00Z",
                       "extra_captures": [], "parent_id": null, "started_at": null, "updated_at": "2026-10-02T00:00:00Z",
                       "history": [{"at": "2026-10-02T00:00:00Z", "kind": "started"}]}],
            "calls": [], "pending": [], "reports": []
        });
        std::fs::write(dir.join("store.json"), serde_json::to_vec_pretty(&old).unwrap()).unwrap();
        let s = Store::open(&dir).unwrap();
        let t = get(&s, "t1");
        assert!(t.checklist.is_empty() && t.notes.is_empty() && s.snapshot().projects.is_empty());
        let saved: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.join("store.json")).unwrap()).unwrap();
        for (k, v) in old["todos"][0].as_object().unwrap() {
            assert_eq!(&saved["todos"][0][k], v, "field {k} survives a load and save");
        }
        assert_eq!((&saved["projects"], &saved["todos"][0]["checklist"], &saved["todos"][0]["notes"]), (&serde_json::json!([]), &serde_json::json!([]), &serde_json::json!([])));
        assert_eq!(Store::open(&dir).unwrap().snapshot().todos[0].history.len(), 1);
    }
}
