import { useState } from "react";
import { useTranslation } from "react-i18next";
import i18n, { followDeviceLanguage, setLanguagePreference } from "./i18n";

type SectionKey = "overview" | "agents" | "projects" | "workflows" | "connections" | "security" | "settings";

const navigation: { key: SectionKey; icon: string }[] = [
  { key: "overview", icon: "◫" },
  { key: "agents", icon: "◉" },
  { key: "projects", icon: "▤" },
  { key: "workflows", icon: "⌘" },
  { key: "connections", icon: "⇄" },
  { key: "security", icon: "⬡" },
  { key: "settings", icon: "⚙" },
];

export default function App() {
  const { t } = useTranslation();
  const [activeSection, setActiveSection] = useState<SectionKey>("overview");
  const [menuOpen, setMenuOpen] = useState(false);

  const stats = [
    { key: "agents", value: t("sample.agentsValue"), icon: "◉", tone: "violet" },
    { key: "projects", value: t("sample.projectsValue"), icon: "▤", tone: "blue" },
    { key: "workflows", value: t("sample.workflowsValue"), icon: "⌘", tone: "amber" },
    { key: "health", value: t("sample.healthValue"), icon: "⬡", tone: "green" },
  ] as const;

  const quickActions = [
    { key: "createAgent", icon: "＋", target: "agents" as SectionKey },
    { key: "newProject", icon: "▤", target: "projects" as SectionKey },
    { key: "buildWorkflow", icon: "⌘", target: "workflows" as SectionKey },
    { key: "manageConnections", icon: "⇄", target: "connections" as SectionKey },
  ] as const;

  const changeLanguage = () => {
    setLanguagePreference(i18n.language.startsWith("fa") ? "en" : "fa");
  };

  const selectSection = (section: SectionKey) => {
    setActiveSection(section);
    setMenuOpen(false);
  };

  const isOverview = activeSection === "overview";

  return (
    <div className="app-shell">
      {menuOpen && <button className="mobile-scrim" aria-label={t("header.menu")} onClick={() => setMenuOpen(false)} />}
      <aside id="primary-navigation" className={`sidebar ${menuOpen ? "sidebar-open" : ""}`}>
        <div className="brand-row">
          <div className="brand-symbol" aria-hidden="true">ط</div>
          <div className="brand-copy">
            <strong>{t("brand")}</strong>
            <span>{t("brandSubtitle")}</span>
          </div>
        </div>

        <div className="workspace-label">{t("workspace")}</div>
        <nav className="main-nav" aria-label={t("brand")}>
          {navigation.map((item) => (
            <button
              className={`nav-item ${activeSection === item.key ? "nav-item-active" : ""}`}
              key={item.key}
              onClick={() => selectSection(item.key)}
              aria-current={activeSection === item.key ? "page" : undefined}
            >
              <span className="nav-icon" aria-hidden="true">{item.icon}</span>
              <span>{t(`nav.${item.key}`)}</span>
              {item.key === "agents" && <span className="nav-count">۰</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="sidebar-orbit" aria-hidden="true">
            <span className="orbit-dot" />
            <span className="orbit-ring" />
          </div>
          <p>{t("footer")}</p>
          <span className="version-label">TOLOOU · PREVIEW 0.1</span>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="topbar-start">
            <button className="icon-button mobile-menu-button" onClick={() => setMenuOpen(true)} aria-label={t("header.menu")} aria-controls="primary-navigation" aria-expanded={menuOpen}>
              <span aria-hidden="true">☰</span>
            </button>
            <div className="breadcrumb"><span>{t("brand")}</span><b>/</b><strong>{isOverview ? t("nav.overview") : t(`navPage.${activeSection}`)}</strong></div>
          </div>
          <div className="topbar-actions">
            <label className="search-box">
              <span aria-hidden="true">⌕</span>
              <input type="search" placeholder={t("header.search")} aria-label={t("header.search")} />
              <kbd>⌘ K</kbd>
            </label>
            <button className="icon-button notification-button" aria-label={t("header.notifications")}>
              <span aria-hidden="true">♧</span>
              <i />
            </button>
            <button className="language-button" onClick={changeLanguage}>{t("header.language")}</button>
            <button className="language-button follow-device-button" aria-label={t("header.followDevice")} onClick={followDeviceLanguage}>{t("header.followDevice")}</button>
            <div className="profile-avatar" aria-label={t("header.profile")}>م</div>
          </div>
        </header>

        <div className="page-content">
          {isOverview ? (
            <>
              <section className="welcome-row">
                <div>
                  <div className="eyebrow"><span className="eyebrow-line" /> TOLOOU CONTROL CENTER</div>
                  <h1>{t("welcome")}</h1>
                  <p className="welcome-subtitle">{t("welcomeSubtitle")}</p>
                </div>
                <div className="welcome-decoration" aria-hidden="true">
                  <span className="decoration-core">ط</span>
                  <span className="decoration-ring ring-one" />
                  <span className="decoration-ring ring-two" />
                </div>
              </section>

              <section className="demo-banner" aria-label={t("demoNotice")}>
                <span className="demo-icon" aria-hidden="true">i</span>
                <div>
                  <strong>{t("demoNotice")}</strong>
                  <p>{t("demoDescription")}</p>
                </div>
              </section>

              <section className="stats-grid" aria-label={t("welcome")}>
                {stats.map((stat) => (
                  <article className="stat-card" key={stat.key}>
                    <div className="stat-topline">
                      <span className="stat-label">{t(`stats.${stat.key}`)}</span>
                      <span className={`stat-icon stat-icon-${stat.tone}`} aria-hidden="true">{stat.icon}</span>
                    </div>
                    <div className="stat-value"><bdi>{stat.value}</bdi></div>
                    <div className="stat-foot"><span className="status-dot" />{t("status.waiting")}</div>
                  </article>
                ))}
              </section>

              <section className="content-grid">
                <article className="panel activity-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>{t("sections.activity")}</h2>
                      <p>{t("sections.activitySubtitle")}</p>
                    </div>
                    <span className="panel-menu" aria-hidden="true">•••</span>
                  </div>
                  <div className="empty-state">
                    <div className="empty-illustration" aria-hidden="true">
                      <span className="empty-circle circle-a" />
                      <span className="empty-circle circle-b" />
                      <span className="empty-center">⌁</span>
                    </div>
                    <strong>{t("activity.emptyTitle")}</strong>
                    <p>{t("activity.emptyText")}</p>
                  </div>
                </article>

                <article className="panel quick-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>{t("sections.quick")}</h2>
                      <p>{t("sections.quickSubtitle")}</p>
                    </div>
                  </div>
                  <div className="quick-list">
                    {quickActions.map((action) => (
                      <button className="quick-action" key={action.key} onClick={() => selectSection(action.target)}>
                        <span className="quick-icon" aria-hidden="true">{action.icon}</span>
                        <span>{t(`quick.${action.key}`)}</span>
                        <span className="quick-arrow" aria-hidden="true">↗</span>
                      </button>
                    ))}
                  </div>
                </article>
              </section>

              <section className="panel system-panel">
                <div className="panel-heading">
                  <div>
                    <h2>{t("sections.system")}</h2>
                    <p>{t("sections.systemSubtitle")}</p>
                  </div>
                  <span className="system-pending">{t("status.notConfigured")}</span>
                </div>
                <div className="system-line">
                  <span className="system-indicator" />
                  <span>API و هستهٔ اجرایی</span>
                  <b>{t("status.waiting")}</b>
                </div>
              </section>
            </>
          ) : (
            <section className="placeholder-page panel">
              <div className="placeholder-symbol" aria-hidden="true">{navigation.find((item) => item.key === activeSection)?.icon}</div>
              <div className="eyebrow">TOLOOU MODULE</div>
              <h1>{t(`navPage.${activeSection}`)}</h1>
              <p>{t("comingSoon")}</p>
              <button className="primary-button" onClick={() => selectSection("overview")}>{t("nav.overview")}</button>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
