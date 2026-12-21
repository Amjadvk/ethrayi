// A finished split. Read-only by design: numbers people already settled on shouldn't change.

import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { displayVenue, type BillSession } from "../../shared/model";
import { ApiError } from "../api";
import { Alert, EmptyState, Icon, Menu, NavButton, Notice, Screen } from "../components/ui";
import { useStore } from "../store";
import { SummaryView } from "./Summary";

export function CompletedSplit() {
  const { id = "" } = useParams();
  const store = useStore();
  const navigate = useNavigate();
  const cached = store.history.find((s) => s.id === id) ?? null;
  const [session, setSession] = useState<BillSession | null>(cached);
  const [missing, setMissing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cached) { setSession(cached); return; }
    if (!store.historyLoaded) return;
    void store.findSplit(id).then((found) => (found ? setSession(found) : setMissing(true)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, cached, store.historyLoaded]);

  const remove = async () => {
    setConfirming(false);
    try { await store.deleteSplit(id); navigate("/history", { replace: true }); }
    catch (e) { setError((e as ApiError).message); }
  };

  return (
    <Screen title={session ? displayVenue(session) : "Split"} large={false}
      left={<NavButton onClick={() => navigate(-1)}><Icon name="chevronLeft" weight="bold" />Back</NavButton>}
      right={session && <Menu label="More" items={[{ label: "Delete from History", icon: "trash", destructive: true, onClick: () => setConfirming(true) }]} />}>
      <div className="mt-4" />
      {error && <div className="mb-4"><Notice tone="error">{error}</Notice></div>}
      {missing ? <EmptyState icon="receipt" art="/art/receipt.webp" title="Not found" message="This split is no longer in your history." />
        : session ? <SummaryView session={session} />
        : <div className="stack"><div className="skeleton block" /><div className="skeleton block" /></div>}
      <Alert open={confirming} title="Delete this split?" message="This removes the record permanently."
        actions={[{ label: "Cancel", role: "cancel", onClick: () => setConfirming(false) }, { label: "Delete", role: "destructive", onClick: () => void remove() }]} />
    </Screen>
  );
}
