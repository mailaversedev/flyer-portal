import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import ApiService from "../services/ApiService";

export default function useFlyerPosting() {
  const { t } = useTranslation();
  const [isCreditRequestOpen, setIsCreditRequestOpen] = useState(false);
  const openCreditRequest = () => setIsCreditRequestOpen(true);
  const closeCreditRequest = useCallback(() => setIsCreditRequestOpen(false), []);

  const postFlyer = async (payload) => {
    try {
      return await ApiService.createFlyer(payload);
    } catch (error) {
      if (error?.status !== 402 || error?.code !== "INSUFFICIENT_CREDIT") throw error;
      openCreditRequest();
      return null;
    }
  };

  const completeCreditRequest = () => {
    closeCreditRequest();
    toast.success(t("targetBudget.flyerCreditRequestSubmitted"));
  };

  return { postFlyer, isCreditRequestOpen, openCreditRequest, closeCreditRequest, completeCreditRequest };
}
