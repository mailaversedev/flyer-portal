import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import ApiService from "../services/ApiService";

export default function useFlyerPosting() {
  const { t } = useTranslation();
  const [needsCredit, setNeedsCredit] = useState(false);

  const postFlyer = async (payload) => {
    try {
      return await ApiService.createFlyer(payload);
    } catch (error) {
      if (error?.status !== 402 || error?.code !== "INSUFFICIENT_CREDIT") throw error;
      setNeedsCredit(true);
      return null;
    }
  };

  const closeCreditRequest = useCallback(() => setNeedsCredit(false), []);
  const completeCreditRequest = () => {
    closeCreditRequest();
    toast.success(t("targetBudget.flyerCreditRequestSubmitted"));
  };

  return { postFlyer, needsCredit, closeCreditRequest, completeCreditRequest };
}
