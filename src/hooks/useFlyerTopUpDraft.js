import { useCallback, useEffect, useRef } from "react";
import { toast } from "react-toastify";
import { clearFlyerTopUp, prepareFlyerTopUp, writeFlyerTopUp } from "../utils/FlyerTopUpDraft";

export default function useFlyerTopUpDraft(path, draftId, draft, t) {
  const queue = useRef(Promise.resolve());
  const finished = useRef(false);

  useEffect(() => {
    if (!draftId || finished.current) return undefined;
    const prepared = prepareFlyerTopUp(draft).then(
      (data) => ({ data }),
      (error) => ({ error }),
    );
    queue.current = queue.current.then(async () => {
      const result = await prepared;
      if (result.error) throw result.error;
      await writeFlyerTopUp(path, draftId, result.data);
    }).catch((error) => {
      console.error("Could not save flyer draft:", error);
      toast.error(t("kpayPayment.draftSaveError"));
    });
    return undefined;
  }, [path, draftId, draft, t]);

  return useCallback(async () => {
    if (!draftId) return;
    finished.current = true;
    await queue.current;
    await clearFlyerTopUp(path, draftId);
  }, [path, draftId]);
}
