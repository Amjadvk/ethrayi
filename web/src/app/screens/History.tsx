// Every finished split, newest first, searchable by place, meal or person.

import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { splitSession } from "../../shared/billCalculator";
import { displayTitle, occurredAt, type BillSession } from "../../shared/model";
import { EmptyState, Icon, Screen } from "../components/ui";
import { useStore } from "../store";
import { ActivityRow } from "./Home";

export function History() {
  const store = useStore();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");

  const months = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...store.history].sort((a, b) => occurredAt(b) - occurredAt(a));
    const matching = q ? sorted.filter((s) => [s.receipt?.restaurantName ?? "", displayTitle(s), s.title, ...s.participants.map((p) => p.name)].join(" ").toLowerCase().includes(q)) : sorted;
    const groups: { key: string; sessions: BillSession[] }[] = [];
    for (const s of matching) {
      const key = new Date(occurredAt(s)).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
      const last = groups[groups.length - 1];
      if (last?.key === key) last.sessions.push(s); else groups.push({ key, sessions: [s] });
    }
    return groups;
  }, [store.history, query]);

  const shareOf = (s: BillSession) => {
    const me = s.participants.find((p) => p.personId !== null && p.personId === store.you?.id);
    return me ? splitSession(s).participants.find((b) => b.participantId === me.id)?.total ?? null : null;
  };

  return (
    <Screen title="History">
      <label className="search"><Icon name="search" /><input type="search" placeholder="Restaurant, meal or person" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search history" /></label>
      {!store.historyLoaded ? (
        <div className="group">{[0, 1, 2].map((i) => <div key={i} className="row tall"><div className="skeleton tile" /><div className="grow stack-2"><div className="skeleton line" /><div className="skeleton line short" /></div></div>)}</div>
      ) : months.length === 0 ? (
        query ? <EmptyState icon="search" title="Nothing found" message={`No split matches "${query}".`} />
          : <EmptyState icon="history" art="/art/receipt.webp" title="No splits yet" message="Finished splits are kept here, so you can look up who owed what later." />
      ) : months.map(({ key, sessions }) => (
        <section key={key}>
          <div className="group-label">{key}</div>
          <div className="group">
            {sessions.map((s) => <ActivityRow key={s.id} session={s} share={shareOf(s)} onOpen={() => navigate(`/history/${s.id}`)} />)}
          </div>
        </section>
      ))}
    </Screen>
  );
}
