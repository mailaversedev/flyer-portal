import { useCallback, useContext, useEffect, useRef, useState } from "react";
import ApiService from "../../services/ApiService";
import DashboardSearchContext from "../Layout/DashboardSearchContext";

export default function useAdminSearch(page) {
  const { query } = useContext(DashboardSearchContext);
  const term = query.trim();
  const [data, setData] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const version = useRef(0);

  const load = useCallback(async (nextCursor, currentVersion) => {
    setLoading(true);
    setError(false);
    try {
      const response = await ApiService.searchAdminPage(page, term, nextCursor);
      if (!response?.success || !Array.isArray(response.data) || !response.pagination) {
        throw new Error("Invalid admin search response");
      }
      if (version.current !== currentVersion) return;
      setData((current) => nextCursor ? [...current, ...response.data] : response.data);
      setCursor(response.pagination.nextCursor || null);
    } catch (loadError) {
      console.error("Failed to search admin records", loadError);
      if (version.current === currentVersion) setError(true);
    } finally {
      if (version.current === currentVersion) setLoading(false);
    }
  }, [page, term]);

  useEffect(() => {
    const versionRef = version;
    const currentVersion = ++versionRef.current;
    setData([]);
    setCursor(null);
    setError(false);
    setLoading(Boolean(term));
    if (!term) return undefined;
    const timer = setTimeout(() => load(null, currentVersion), 400);
    return () => {
      clearTimeout(timer);
      versionRef.current++;
    };
  }, [term, load, retry]);

  return {
    active: Boolean(term), data, setData, loading, error, cursor,
    loadMore: () => load(cursor, version.current),
    retry: () => setRetry((current) => current + 1),
  };
}
