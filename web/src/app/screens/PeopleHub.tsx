// Everyone you split with, and the groups they belong to.

import { useEffect, useState } from "react";
import type { Group, Person } from "../../shared/model";
import { ApiError } from "../api";
import { Alert, Avatar, EmptyState, Icon, NavButton, noAutocorrect, Notice, Screen, Sheet } from "../components/ui";
import { useStore } from "../store";

export function PeopleHub() {
  const store = useStore();
  const [newName, setNewName] = useState("");
  const [editingGroup, setEditingGroup] = useState<Group | "new" | null>(null);
  const [editingPerson, setEditingPerson] = useState<Person | null>(null);
  const [error, setError] = useState<string | null>(null);

  const add = async () => {
    if (!newName.trim()) return;
    try { await store.addPerson(newName); setNewName(""); } catch (e) { setError((e as ApiError).message); }
  };
  const groupsOf = (p: Person) => store.groups.filter((g) => g.memberIds.includes(p.id)).map((g) => g.name).join(", ");

  return (
    <Screen title="People" right={<NavButton circle label="New group" onClick={() => setEditingGroup("new")}><Icon name="plus" weight="bold" /></NavButton>}>
      {error && <div className="mb-4"><Notice tone="error">{error}</Notice></div>}

      <div className="group-label">Groups</div>
      <div className="group">
        {store.groups.map((g) => (
          <button key={g.id} type="button" className="row" onClick={() => setEditingGroup(g)}>
            <span className="avatar-stack fixed">{store.members(g).slice(0, 4).map((p) => <Avatar key={p.id} name={p.name} colorIndex={p.colorIndex} size={28} />)}</span>
            <span className="grow"><span className="title">{g.name}</span><span className="t-foot c2">{g.memberIds.length} people</span></span>
            <Icon name="chevronRight" className="chev" />
          </button>
        ))}
        <button type="button" className="row action" onClick={() => setEditingGroup("new")}><Icon name="plusCircle" size={22} />New group</button>
      </div>
      <p className="group-note">A group is a saved set of people. Start a split with one in a single tap.</p>

      <div className="group-label">{store.people.length ? `${store.people.length} people` : "People"}</div>
      <div className="group">
        <form className="row" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <Icon name="personPlus" className="c2" size={22} />
          <input placeholder="Add a person" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="Add a person" autoCapitalize="words" {...noAutocorrect} enterKeyHint="done" />
          {newName.trim() && <button type="submit" className="btn sm tinted">Add</button>}
        </form>
        {store.people.map((p) => (
          <button key={p.id} type="button" className="row with-avatar" onClick={() => setEditingPerson(p)}>
            <Avatar name={p.name} colorIndex={p.colorIndex} you={p.id === store.you?.id} />
            <span className="grow">{p.name}{p.id === store.you?.id && <span className="c2"> (you)</span>}</span>
            <span className="t-foot c2 truncate aside">{groupsOf(p)}</span>
          </button>
        ))}
      </div>
      {store.people.length === 0 && <EmptyState icon="people" art="/art/people.webp" title="No one yet" message="People you split with are saved here automatically. Add your usual crew above." />}

      <GroupSheet group={editingGroup} onClose={() => setEditingGroup(null)} />
      <PersonSheet person={editingPerson} onClose={() => setEditingPerson(null)} />
    </Screen>
  );
}

function GroupSheet({ group, onClose }: { group: Group | "new" | null; onClose: () => void }) {
  const store = useStore();
  const existing = group && group !== "new" ? group : null;
  const [name, setName] = useState("");
  const [members, setMembers] = useState<Set<string>>(new Set());
  const [newName, setNewName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => { setName(existing?.name ?? ""); setMembers(new Set(existing?.memberIds ?? [])); setNewName(""); }, [group]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: string) => setMembers((m) => { const next = new Set(m); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const addPerson = async () => { if (!newName.trim()) return; const p = await store.addPerson(newName); setMembers((m) => new Set(m).add(p.id)); setNewName(""); };
  const save = async () => {
    const ordered = store.people.map((p) => p.id).filter((id) => members.has(id));
    if (existing) await store.updateGroup({ ...existing, name: name.trim(), memberIds: ordered }); else await store.addGroup(name, ordered);
    onClose();
  };

  return (
    <Sheet open={group !== null} title={existing ? "Edit Group" : "New Group"} onDismiss={onClose}
      left={<NavButton onClick={onClose}>Cancel</NavButton>} right={<NavButton bold disabled={!name.trim() || members.size === 0} onClick={() => void save()}>Save</NavButton>}>
      <div className="group mt-2"><div className="row"><input placeholder="Group name, e.g. Office Lunch" value={name} onChange={(e) => setName(e.target.value)} aria-label="Group name" autoCapitalize="words" {...noAutocorrect} /></div></div>
      <div className="group-label">Members</div>
      <div className="group">
        {store.people.map((p) => (
          <button key={p.id} type="button" className="row with-avatar" onClick={() => toggle(p.id)} aria-pressed={members.has(p.id)}>
            <Avatar name={p.name} colorIndex={p.colorIndex} /><span className="grow">{p.name}</span>
            <Icon name={members.has(p.id) ? "checkCircle" : "circle"} weight={members.has(p.id) ? "fill" : "regular"} size={24} className={members.has(p.id) ? "tint" : "c3"} />
          </button>
        ))}
        <form className="row" onSubmit={(e) => { e.preventDefault(); void addPerson(); }}>
          <Icon name="personPlus" className="c2" size={22} />
          <input placeholder="Add someone new" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="Add someone new" autoCapitalize="words" {...noAutocorrect} enterKeyHint="done" />
          {newName.trim() && <button type="submit" className="btn sm tinted">Add</button>}
        </form>
      </div>
      {existing && <div className="group spaced"><button type="button" className="row destructive" onClick={() => setConfirmDelete(true)}>Delete Group</button></div>}
      <Alert open={confirmDelete} title="Delete this group?" message="The people in it stay saved."
        actions={[{ label: "Cancel", role: "cancel", onClick: () => setConfirmDelete(false) },
          { label: "Delete", role: "destructive", onClick: async () => { setConfirmDelete(false); if (existing) await store.deleteGroup(existing.id); onClose(); } }]} />
    </Sheet>
  );
}

function PersonSheet({ person, onClose }: { person: Person | null; onClose: () => void }) {
  const store = useStore();
  const [name, setName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => { setName(person?.name ?? ""); }, [person]);
  const save = async () => { if (person && name.trim() && name.trim() !== person.name) await store.renamePerson(person.id, name); onClose(); };
  return (
    <Sheet open={!!person} title="Edit Person" onDismiss={onClose}
      left={<NavButton onClick={onClose}>Cancel</NavButton>} right={<NavButton bold disabled={!name.trim()} onClick={() => void save()}>Save</NavButton>}>
      <div className="group mt-2">
        <form className="row" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" autoCapitalize="words" {...noAutocorrect} enterKeyHint="done" />
        </form>
      </div>
      {person?.id !== store.you?.id && (
        <div className="group spaced"><button type="button" className="row destructive" onClick={() => setConfirmDelete(true)}>Delete Person</button></div>
      )}
      <p className="group-note">Past splits keep their name.</p>
      <Alert open={confirmDelete} title={`Delete ${person?.name ?? "this person"}?`} message="They'll be removed from People and any groups."
        actions={[{ label: "Cancel", role: "cancel", onClick: () => setConfirmDelete(false) },
          { label: "Delete", role: "destructive", onClick: async () => { setConfirmDelete(false); if (person) await store.deletePerson(person.id); onClose(); } }]} />
    </Sheet>
  );
}
