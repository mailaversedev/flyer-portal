import { useEffect, useState } from "react";
import ApiService from "../services/ApiService";

export default function useFlyerGenerationWallet(enabled) {
  const [walletSummary, setWalletSummary] = useState(null);
  const [isWalletLoading, setIsWalletLoading] = useState(enabled);

  useEffect(() => {
    if (!enabled) {
      setIsWalletLoading(false);
      return;
    }

    let active = true;
    setIsWalletLoading(true);
    async function loadWallet() {
      try {
        const response = await ApiService.getCompanyWallet();
        if (!response.success || !response.data) throw new Error(response.message || "No wallet data returned");
        if (active) setWalletSummary((current) => current || response.data);
      } catch (error) {
        if (active) console.error("Failed to load flyer generation wallet:", error);
      } finally {
        if (active) setIsWalletLoading(false);
      }
    }
    loadWallet();
    return () => { active = false; };
  }, [enabled]);

  function updateAfterBilling(billing) {
    if (!billing) return;
    setWalletSummary((current) => ({
      ...current,
      balance: typeof billing.newBalance === "number" ? billing.newBalance : current?.balance,
      dailyFreeAttemptsRemaining: typeof billing.dailyFreeAttemptsRemaining === "number"
        ? billing.dailyFreeAttemptsRemaining : current?.dailyFreeAttemptsRemaining,
      dailyFreeAttemptsUsed: typeof billing.dailyFreeAttemptsUsed === "number"
        ? billing.dailyFreeAttemptsUsed : current?.dailyFreeAttemptsUsed,
      updatedAt: new Date().toISOString(),
    }));
  }

  return { walletSummary, setWalletSummary, isWalletLoading, updateAfterBilling };
}
