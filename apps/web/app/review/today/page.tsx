import { AppShell } from "@minuform/ui";
import { notFound } from "next/navigation";
import styles from "./today.module.css";

const entries = [
  { start: "09:00", title: "Architecture review", project: "Northstar · Architecture", duration: "2h 30m" },
  { start: "12:45", title: "Presales discovery", project: "Northstar · Growth", duration: "1h 30m" },
  { start: "15:00", title: "Engineering", project: "Harborist · Development", duration: "1h 15m" },
];

export default function TodayReviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();

  return (
    <AppShell
      destination="today"
      headingDetail={<p className={styles.eyebrow}>Wednesday, 6 January</p>}
      headingAction={<button className={styles.action} disabled>+ Add entry</button>}
    >
      <div className={styles.layout}>
        <div>
          <section aria-labelledby="tracking">
            <h2 className={styles.eyebrow} id="tracking"><span className={styles.dot} /> Now tracking</h2>
            <div className={styles.timer}>
              <time dateTime="PT1H24M36S" aria-label="1 hour, 24 minutes, 36 seconds">01:24:36</time>
              <button className={`${styles.action} ${styles.stop}`} disabled><span className={styles.stopIcon} aria-hidden="true" />Stop</button>
            </div>
            <p className={styles.project}>Northstar / Architecture</p>
            <p className={styles.secondary}>Working on solution design</p>
          </section>
          <section className={styles.entries} aria-labelledby="entries">
            <div className={styles.entryHeading}>
              <h2 id="entries">Your day</h2>
              <p className={styles.secondary}>3 completed entries</p>
            </div>
            <ul>
              {entries.map(({ start, title, project, duration }) => (
                <li key={start}>
                  <time className={styles.secondary} dateTime={start}>{start}</time>
                  <div><strong>{title}</strong><p className={styles.secondary}>{project}</p></div>
                  <span>{duration}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <aside className={styles.summary} aria-label="Time summary">
          <dl>
            <div>
              <dt className={styles.eyebrow}>Today</dt>
              <dd>6h 39m</dd>
            </div>
            <div>
              <dt className={styles.eyebrow}>This month</dt>
              <dd>94h <small>/ 160h</small></dd>
              <dd className={styles.progress}>
                <progress aria-label="Monthly target" value={94} max={160} />
                <p className={styles.secondary}>59% of your target</p>
              </dd>
            </div>
            <div>
              <dt className={styles.eyebrow}>Estimated billable value</dt>
              <dd>14,580 PLN</dd>
              <dd className={styles.secondary}>81 billable hours · 180 PLN/h</dd>
            </div>
          </dl>
        </aside>
      </div>
    </AppShell>
  );
}
