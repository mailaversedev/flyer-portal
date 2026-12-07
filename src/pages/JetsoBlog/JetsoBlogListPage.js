import React, { useCallback, useEffect, useState } from "react";
import { Link, Navigate } from "react-router";
import { useTranslation } from "react-i18next";
import { isSuperAdmin } from "../../utils/AuthUtil";
import ApiService from "../../services/ApiService";
import PageHeader from "../../components/PageHeader/PageHeader";
import EditableRow from "../../components/EditableRow/EditableRow";
import useAdminSearch from "../../components/PlatformAdmin/useAdminSearch";
import AdminSearchState from "../../components/PlatformAdmin/AdminSearchState";
import { getJetsoPostUrl } from "./blogUtils";
import "../../components/Dashboard/CampaignTable.css";
import "./JetsoBlog.css";

const JetsoBlogListPage = () => {
  const { t } = useTranslation();
  const [posts, setPosts] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const search = useAdminSearch("jetso-blog");
  const visiblePosts = search.active ? search.data : posts;
  const hasPublishedPosts = visiblePosts.some((post) => post.status === "published");

  const loadPosts = useCallback(async (after = null, append = false) => {
    setLoading(true);
    setError("");
    try {
      const response = await ApiService.getJetsoBlogPosts(after, 20);
      const data = response?.data || [];
      setPosts((current) => append ? [...current, ...data] : data);
      setNextCursor(response?.pagination?.nextCursor || null);
    } catch (loadError) {
      setError(loadError.message || t("jetsoBlog.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (isSuperAdmin()) loadPosts();
  }, [loadPosts]);

  if (!isSuperAdmin()) return <Navigate to="/platform-admin" replace />;

  const formatDate = (value) => {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
  };

  return (
    <main className="jetso-blog-page jetso-blog-list-page">
      <PageHeader
        description={t("jetsoBlog.description")}
        actions={
          <Link className="page-header-button page-header-button--primary" to="/jetso-blog/new">
            {t("jetsoBlog.newPost")}
          </Link>
        }
      />

      {!search.active && error && <div className="jetso-blog-message error" role="alert">{error}</div>}
      <section className="campaign-table" aria-label={t("jetsoBlog.posts")}>
        {search.active && (search.loading || search.error || visiblePosts.length === 0) ? (
          <AdminSearchState search={search} />
        ) : !search.active && loading && posts.length === 0 ? (
          <p className="jetso-blog-empty">{t("jetsoBlog.loading")}</p>
        ) : visiblePosts.length === 0 ? (
          <div className="jetso-blog-empty">
            <h3>{t("jetsoBlog.noPosts")}</h3>
            <p>{t("jetsoBlog.noPostsDescription")}</p>
          </div>
        ) : (
          <div className="table-container">
            <table className="campaigns-table jetso-blog-table">
              <thead>
                <tr>
                  <th>{t("jetsoBlog.article")}</th>
                  <th>{t("jetsoBlog.status")}</th>
                  <th>{t("jetsoBlog.updated")}</th>
                  <th>{t("jetsoBlog.published")}</th>
                  {hasPublishedPosts && <th>{t("jetsoBlog.actions")}</th>}
                </tr>
              </thead>
              <tbody>
                {visiblePosts.map((post) => {
                  const editRoute = `/jetso-blog/${encodeURIComponent(post.id)}/edit`;
                  return (
                    <EditableRow key={post.id} to={editRoute}>
                      <td>
                        <div className="jetso-blog-list-title">
                          <Link className="editable-row-link" to={editRoute}>
                            {post.draft?.header || t("jetsoBlog.untitled")}
                          </Link>
                        </div>
                        <div className="jetso-blog-list-subtitle">{post.draft?.excerpt || post.draft?.bodyText || ""}</div>
                      </td>
                      <td><span className={`jetso-blog-status jetso-blog-status-${post.status}`}>{t(`jetsoBlog.statusLabels.${post.status}`, post.status)}</span></td>
                      <td>{formatDate(post.updatedAt)}</td>
                      <td>{post.publishedAt ? formatDate(post.publishedAt) : post.draft?.scheduledAt ? `${t("jetsoBlog.scheduled")} ${formatDate(post.draft.scheduledAt)}` : "—"}</td>
                      {hasPublishedPosts && (
                        <td className="jetso-blog-row-actions">
                          {post.status === "published" && <a href={getJetsoPostUrl(post.id)} target="_blank" rel="noreferrer">{t("jetsoBlog.openPublic")}</a>}
                        </td>
                      )}
                    </EditableRow>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {search.active && !search.loading && !search.error && visiblePosts.length > 0 && <AdminSearchState search={search} />}
        {!search.active && loading && posts.length > 0 && <p className="jetso-blog-loading-more">{t("jetsoBlog.loading")}</p>}
        {!search.active && !loading && nextCursor && (
          <div className="jetso-blog-load-more">
            <button type="button" className="jetso-blog-secondary-button" onClick={() => loadPosts(nextCursor, true)}>
              {t("jetsoBlog.loadMore")}
            </button>
          </div>
        )}
      </section>
    </main>
  );
};

export default JetsoBlogListPage;
