// Awards: your level and how close the next one is, a few numbers worth bragging about, and every
// badge, earned or with its progress. All of it is worked out from History (shared/achievements.ts).

import { motion, useReducedMotion } from "motion/react";
import { useMemo } from "react";
import { progressOf } from "../../shared/achievements";
import { formatPaise } from "../../shared/money";
import { Icon, Screen, Tile, type IconName } from "../components/ui";
import { useStore } from "../store";

export function Awards() {
  const store = useStore();
  const reduce = useReducedMotion();
  const { stats, badges, level } = useMemo(() => progressOf(store.history, store.you?.id ?? null), [store.history, store.you]);
  const earned = badges.filter((b) => b.earned).length;
  const toNext = level.next === null ? null : level.next - level.xp;

  return (
    <Screen title="Awards">
      <div className="stack-8">
        <section className="awards-hero" aria-label="Your level">
          <motion.img className="art" src="/art/trophy.webp" alt="" initial={reduce ? false : { scale: 0.8, rotate: -6, opacity: 0 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ type: "spring", stiffness: 220, damping: 16 }} />
          <span className="badge brand">Level {level.number}</span>
          <span className="lvl">{level.title}</span>
          <span className="t-sub c2">{toNext === null ? "Top level. Legendary." : `${toNext} XP to level ${level.number + 1}`}</span>
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level.progress * 100)}>
            <motion.span initial={reduce ? false : { width: 0 }} animate={{ width: `${Math.round(level.progress * 100)}%` }} transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }} />
          </div>
        </section>

        <section aria-label="Your numbers">
          <div className="stat-grid">
            <Stat icon="flame" tone="brand" label="Week streak" value={`${stats.streakWeeks}`} hint={stats.bestStreakWeeks > stats.streakWeeks ? `Best ${stats.bestStreakWeeks}` : "Your best yet"} />
            <Stat icon="receipt" tone="amber" label="Bills split" value={`${stats.bills}`} hint={formatPaise(stats.totalPaise)} />
            <Stat icon="people" tone="blue" label="Friends" value={`${stats.friends}`} hint={`Biggest table ${stats.biggestTable || 0}`} />
            <Stat icon="heart" tone="pink" label="Top buddy" value={stats.topBuddy ? stats.topBuddy.name.split(" ")[0]! : "–"} hint={stats.topBuddy ? `${stats.topBuddy.count} meals together` : "Split with a friend"} />
          </div>
        </section>

        <section aria-label="Badges">
          <div className="section-head"><h2>Badges</h2><span className="badge brand">{earned} of {badges.length}</span></div>
          <div className="badge-grid">
            {badges.map((b, i) => (
              <motion.div key={b.id} className={`badge-cell ${b.earned ? "earned" : "locked"}`} data-tone={b.tone}
                initial={reduce ? false : { opacity: 0, y: 12, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ delay: 0.03 * i, duration: 0.35 }}>
                <span className="medal">
                  <Icon name={b.icon as IconName} weight="fill" />
                  {!b.earned && <span className="lock"><Icon name="locked" weight="bold" /></span>}
                </span>
                <span className="name">{b.title}</span>
                <span className="hint">{b.detail}</span>
                {!b.earned && b.progress > 0 && <span className="progress"><span style={{ width: `${Math.round(b.progress * 100)}%` }} /></span>}
              </motion.div>
            ))}
          </div>
        </section>
      </div>
    </Screen>
  );
}

function Stat({ icon, tone, label, value, hint }: { icon: IconName; tone: "brand" | "amber" | "blue" | "pink"; label: string; value: string; hint: string }) {
  return (
    <div className="stat">
      <Tile icon={icon} tone={tone} size="sm" />
      <span className="stat-label">{label}</span>
      <span className="stat-value truncate">{value}</span>
      <span className="t-cap c2">{hint}</span>
    </div>
  );
}
