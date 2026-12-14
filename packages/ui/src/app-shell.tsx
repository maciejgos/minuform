import type { ReactNode, Ref } from "react";

const destinations = {
  today: { title: "Today", empty: "No entries today.", path: "/" },
  history: { title: "History", empty: "No recorded entries yet.", path: "/history" },
  reports: { title: "Reports", empty: "No time to report yet.", path: "/reports" },
  settings: { title: "Settings", empty: "", path: "/settings" },
  projects: { title: "Projects", empty: "No projects yet.", path: "/projects" },
} as const;

export type Destination = keyof typeof destinations;

const navigation = ["today", "history", "reports"] as const;
const icons = {
  today: "M12 8v4m-3-9h6m2.5 3.5 1-1M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z",
  history: "M7 3v4m10-4v4M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z",
  reports: "M6 19v-5m6 5V9m6 10V4",
};

interface AppShellProps {
  destination: Destination;
  navigationMode?: "path" | "hash";
  children?: ReactNode;
  headingDetail?: ReactNode;
  headingAction?: ReactNode;
  workspaceAction?: ReactNode;
  projectsLink?: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
}

export function AppShell({
  destination,
  navigationMode = "path",
  children,
  headingDetail,
  headingAction,
  workspaceAction,
  headingRef,
  projectsLink = false,
}: AppShellProps) {
  const page = destinations[destination];
  const hashNavigation = navigationMode === "hash";
  const projects = projectsLink && (
    <a className="shell-projects-link" href={hashNavigation ? "#/projects" : destinations.projects.path}
      aria-current={destination === "projects" ? "page" : undefined}>Projects</a>
  );
  const workspaceControls = workspaceAction && <div className="shell-workspace-action">{workspaceAction}</div>;

  return (
    <div className="app-shell" data-destination={destination}>
      <header className="shell-sidebar">
        <div className="shell-brand">
          <span className="shell-mark" aria-hidden="true" />
          minuform
        </div>
        <nav className="shell-navigation" aria-label="Primary">
          {navigation.map((key) => (
            <a
              key={key}
              href={hashNavigation ? `#/${key}` : destinations[key].path}
              aria-current={key === destination ? "page" : undefined}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={icons[key]} />
              </svg>
              {destinations[key].title}
            </a>
          ))}
        </nav>
        {hashNavigation ? (
          <>
            <nav className="shell-navigation shell-settings" aria-label="Settings">
              <a href="#/settings" aria-current={destination === "settings" ? "page" : undefined}>Settings</a>
            </nav>
            <div className="shell-workspace">
              <span aria-hidden="true">P</span>
              <div>
                {destination === "today" ? <><strong>Personal</strong><small>Workspace</small></> : "Personal workspace"}
                {projects}
              </div>
              {workspaceControls}
            </div>
          </>
        ) : (
          <div className="shell-web-footer">
            <nav aria-label="Workspace">
              <a className="shell-profile-link" href={destinations.settings.path} aria-label="Personal workspace settings"
                aria-current={destination === "settings" ? "page" : undefined}>
                <span className="shell-profile-avatar" aria-hidden="true">P</span>
                <span>Personal<span className="shell-profile-description">Workspace</span></span>
              </a>
              {projects}
            </nav>
            {workspaceControls}
          </div>
        )}
      </header>
      <main className="shell-main" aria-labelledby="page-title">
        <div className="shell-heading">
          <div>
            {headingDetail}
            <h1 id="page-title" ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{page.title}</h1>
          </div>
          {headingAction}
        </div>
        {children ?? <p className="shell-empty">{page.empty}</p>}
      </main>
    </div>
  );
}
