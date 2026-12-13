import ApiService from "../services/ApiService";
import { getFlyerGenerationTokenCost } from "./FlyerContentUtil";
import { normalizeLeafletResolution } from "./LeafletNormalizationUtil";

export async function generateFlyerCover(data, { isSuperAdminUser, t }) {
  const resolution = normalizeLeafletResolution(data.resolution);
  if (!isSuperAdminUser) {
    const wallet = await ApiService.getCompanyWallet();
    const freeAttempts = Number(wallet.data?.dailyFreeAttemptsRemaining);
    const balance = Number(wallet.data?.balance);
    if (!wallet.success || !Number.isFinite(freeAttempts) || !Number.isFinite(balance)) {
      throw new Error(t("qrGeneration.walletFailed"));
    }
    if (freeAttempts <= 0 && balance < getFlyerGenerationTokenCost(resolution)) {
      throw new Error(t("leafletCreation.tokenIndicatorLowBalance"));
    }
  }

  const result = await ApiService.generateLeaflet(data);
  const coverPhoto = result.images?.[0]?.url || result.flyer_output_path;
  if (!coverPhoto || !/^https:\/\//i.test(coverPhoto)) {
    throw new Error(t("qrGeneration.imageFailed"));
  }
  if (isSuperAdminUser) return { coverPhoto, freeAttempt: false };

  const billing = await ApiService.consumeLeafletTokens({ resolution, flyerOutputPath: coverPhoto });
  if (!billing.success || !billing.data) throw new Error(billing.message || t("qrGeneration.billingFailed"));
  return { coverPhoto, freeAttempt: Boolean(billing.data.usedFreeAttempt), billingData: billing.data };
}
