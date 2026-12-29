import {
  blobUrlToFile,
  dataUrlToFile,
  isBlobUrl,
  isDataUrl,
  isFile,
} from "../utils/FileUtil";
import {
  normalizeLeafletResolution,
  normalizeTypographyMap,
} from "../utils/LeafletNormalizationUtil";

// API service for flyer-portal
const API_BASE_URL =
  process.env.NODE_ENV === "production"
    ? "" // Use relative URLs in production
    : "http://localhost:3000"; // Development server

const LEAFLET_GENERATE_API_URL =
  "https://flyergenie-prod-91102396327.asia-east1.run.app/v1/images/generate";
const HEX_COLOR_REGEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

class ApiService {
  static _currentCompany = null;
  static _accessToken = null;

  static getAccessToken() {
    return ApiService._accessToken;
  }

  static setAccessToken(token) {
    ApiService._accessToken = token;
  }

  static async getCurrentCompanyIconFile(company = ApiService._currentCompany) {
    console.log("Getting icon for company:", company);
    if (company && company.id) {
      const url = company.icon;
      try {
        // Add cache busting to avoid cached CORS errors
        const fetchUrl = url.includes("?")
          ? `${url}&t=${Date.now()}`
          : `${url}?t=${Date.now()}`;
        const response = await fetch(fetchUrl, { mode: "cors" });
        if (!response.ok) return null;

        // Check content type to avoid using index.html as image (SPA fallback)
        const contentType = response.headers.get("content-type");
        if (contentType && contentType.includes("text/html")) {
          return null;
        }

        const blob = await response.blob();
        // Ensure it's an image
        if (!blob.type.startsWith("image/")) {
          return null;
        }

        // Use the company id as the filename
        return new File([blob], `${company.id}.png`, {
          type: blob.type,
        });
      } catch (error) {
        console.warn("Failed to fetch company icon:", error);
        return null;
      }
    }
    return null;
  }

  // Set current company (called from Header)
  static setCurrentCompany(company) {
    ApiService._currentCompany = company;
  }

  // Get current company
  static getCurrentCompany() {
    return ApiService._currentCompany;
  }

  // Helper method for making API requests
  static async makeRequest(endpoint, options = {}) {
    try {
      const token = ApiService.getAccessToken();
      const shouldAttachToken = options.skipAuth !== true;

      const defaultHeaders = {
        "Content-Type": "application/json",
        ...(shouldAttachToken && token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      };

      // Remove Content-Type header for FormData requests
      if (options.body instanceof FormData) {
        delete defaultHeaders["Content-Type"];
      }

      const response = await fetch(`${API_BASE_URL}${endpoint}`, {
        headers: defaultHeaders,
        credentials: "include",
        ...options,
      });

      if (!response.ok) {
        if (response.status === 401 && shouldAttachToken && !options._retried) {
          try {
            await ApiService.restoreStaffSession();
            return ApiService.makeRequest(endpoint, {
              ...options,
              _retried: true,
            });
          } catch (_error) {
            await ApiService._logoutSession({ revokeSession: false });
            throw new Error("Session expired. Please login again.");
          }
        }

        return await ApiService._handleErrorResponse(response);
      }

      return await response.json();
    } catch (error) {
      console.error(`API Request failed for ${endpoint}:`, error);
      throw error;
    }
  }

  static async _handleErrorResponse(response) {
    const { message, code, data } = await ApiService._extractErrorDetails(response);

    if (response.status === 401) {
      await ApiService._logoutSession();
      throw new Error("Session expired. Please login again.");
    }

    const error = new Error(message);
    error.code = code;
    error.data = data;
    error.status = response.status;
    throw error;
  }

  static async _extractErrorDetails(response) {
    let errorMessage = `API Error: ${response.status} ${response.statusText}`;
    let code;
    let data;

    try {
      const errorPayload = await response.json();
      errorMessage = errorPayload?.message || errorPayload?.error || errorMessage;
      code = errorPayload?.code;
      data = errorPayload?.data;
    } catch (_error) {
      // Ignore non-JSON error payloads and keep the default message.
    }

    return { message: errorMessage, code, data };
  }

  static async _logoutSession({ revokeSession = true } = {}) {
    if (revokeSession) {
      try {
        await fetch(`${API_BASE_URL}/api/auth/staff/logout`, {
          method: "POST",
          credentials: "include",
        });
      } catch (error) {
        console.warn("Failed to revoke staff session:", error);
      }
    }

    ApiService.setAccessToken(null);
    localStorage.removeItem("user");
    localStorage.removeItem("company");

    if (!window.location.pathname.includes("/staff/login")) {
      const current = new URL(window.location.href);
      const isPaymentReturn = current.searchParams.has("kpayPaymentId");
      const isPaymentPage = current.pathname === "/wallet" ||
        /^\/flyer\/create\/(leaflet|qr|query)$/.test(current.pathname);
      let hasPendingPayment = false;
      try {
        hasPendingPayment = isPaymentPage &&
          Boolean(sessionStorage.getItem("kpayTopUpAttemptV1") || sessionStorage.getItem("kpayPending:bundle_purchase"));
      } catch (error) {
        console.warn("Could not preserve the pending payment return path:", error);
      }
      const returnTo = `${current.pathname}${current.search}${current.hash}`;
      window.location.href = isPaymentReturn || hasPendingPayment
        ? `/staff/login?${new URLSearchParams({ returnTo })}`
        : "/staff/login";
    }
  }

  static async logoutSession() {
    await ApiService._logoutSession();
  }

  // POST /api/auth/staff/login - Staff Login
  static async loginStaff(username, password) {
    return this.makeRequest("/api/auth/staff/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
  }

  static async requestStaffPasswordReset(email) {
    return this.makeRequest("/api/auth/staff/request-password-reset", {
      method: "POST",
      body: JSON.stringify({ email }),
      skipAuth: true,
    });
  }

  static async resetStaffPassword(email, otp, newPassword) {
    return this.makeRequest("/api/auth/staff/reset-password", {
      method: "POST",
      body: JSON.stringify({ email, otp, newPassword }),
      skipAuth: true,
    });
  }

  static async changeStaffPassword(newPassword) {
    return this.makeRequest("/api/auth/staff/change-password", {
      method: "POST",
      body: JSON.stringify({ newPassword }),
    });
  }

  // PUT /api/auth/staff/company - Update Company Profile
  static async updateCompanyProfile(companyData) {
    return this.makeRequest("/api/auth/staff/company", {
      method: "PUT",
      body: JSON.stringify(companyData),
    });
  }

  static async getMerchantProducts(after = null, companyId = null) {
    const params = new URLSearchParams();
    if (after) params.set("after", after);
    if (companyId) params.set("companyId", companyId);
    const query = params.toString() ? `?${params.toString()}` : "";
    return this.makeRequest(`/api/auth/staff/products${query}`);
  }

  static async getMerchantProduct(productId) {
    return this.makeRequest(`/api/auth/staff/products/${encodeURIComponent(productId)}`);
  }

  static async getMerchantProductOrders(search = "") {
    const query = search ? `?q=${encodeURIComponent(search)}` : "";
    return this.makeRequest(`/api/auth/staff/product-orders${query}`);
  }

  static async createMerchantProduct(product) {
    return this.makeRequest("/api/auth/staff/products", {
      method: "POST",
      body: JSON.stringify(product),
    });
  }

  static async updateMerchantProduct(productId, product) {
    return this.makeRequest(
      `/api/auth/staff/products/${encodeURIComponent(productId)}`,
      {
        method: "PUT",
        body: JSON.stringify(product),
      },
    );
  }

  // GET /api/internal/buildings - Get HK Buildings
  static async getBuildings(filter, startIndex = 0) {
    return this.makeRequest(`/api/internal/buildings?filter=${encodeURIComponent(filter)}&startIndex=${startIndex}`);
  }

  // GET /api/internal/districts - Get HK Districts
  static async getDistricts() {
    return this.makeRequest(`/api/internal/districts`);
  }

  // GET /api/industries - Get company industries
  static async getCompanyIndustries() {
    return this.makeRequest("/api/industries");
  }

  // POST /api/auth/staff/register - Staff Registration
  static async registerStaff(data) {
    return this.makeRequest("/api/auth/staff/register", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  // PUT /api/auth/staff/profile - Update Staff Profile / Preferences
  static async updateStaffProfile(profileData) {
    return this.makeRequest("/api/auth/staff/profile", {
      method: "PUT",
      body: JSON.stringify(profileData),
    });
  }

  // POST /api/auth/staff/refresh-token - Refresh Staff Token
  static async refreshStaffToken() {
    return ApiService.restoreStaffSession();
  }

  static async restoreStaffSession() {
    const response = await fetch(
      `${API_BASE_URL}/api/auth/staff/refresh-token`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
      },
    );

    if (!response.ok) {
      // If refresh fails (401/404/500), the caller should handle logout
      throw new Error(`Token refresh failed: ${response.status}`);
    }

    const result = await response.json();
    if (result?.success && result?.data?.token) {
      ApiService.setAccessToken(result.data.token);
    }
    return result;
  }

  // POST /api/flyer - Create flyer (leaflet, query, or qr code)
  static async createFlyer(flyerData) {
    return this.makeRequest("/api/flyer", {
      method: "POST",
      body: JSON.stringify(flyerData),
    });
  }

  static async createEvent(data) {
    return this.makeRequest("/api/flyer/events", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  // PUT /api/flyer/:flyerId - Update flyer details
  static async updateFlyer(flyerId, flyerData) {
    return this.makeRequest(`/api/flyer/${flyerId}`, {
      method: "PUT",
      body: JSON.stringify({ data: flyerData }),
    });
  }

  // GET /api/flyer/:flyerId - Get single flyer by ID
  static async getFlyerById(flyerId) {
    return this.makeRequest(`/api/flyer/${flyerId}`);
  }

  // GET /api/flyers - Get all flyers
  static async getFlyers(
    limit = 100,
    after = null,
    sortBy = "createdAt",
    direction = "desc",
    companyId = null,
    includeScheduled = false,
  ) {
    let queryString = `limit=${limit}&sortBy=${sortBy}&direction=${direction}`;
    if (after) {
      queryString += `&after=${after}`;
    }
    if (companyId) {
      queryString += `&companyId=${companyId}`;
    }
    if (includeScheduled) {
      queryString += `&includeScheduled=true`;
    }
    return this.makeRequest(`/api/flyers?${queryString}`);
  }

  static async searchCampaigns(query, type, cursor = null) {
    const params = new URLSearchParams({ q: query, type });
    if (cursor) params.set("cursor", cursor);
    return this.makeRequest(`/api/merchant/campaigns/search?${params.toString()}`);
  }

  static async getAdminUsers(options = {}) {
    const {
      limit = 20,
      direction = "desc",
      nextToken = "",
    } = options;

    const params = new URLSearchParams({
      limit: String(limit),
      direction,
    });

    if (nextToken) {
      params.set("nextToken", nextToken);
    }

    return this.makeRequest(`/api/admin/users?${params.toString()}`);
  }

  static async searchAdminPage(page, query, cursor = null) {
    const params = new URLSearchParams({ q: query });
    if (cursor) params.set("cursor", cursor);
    return this.makeRequest(`/api/admin/search/${encodeURIComponent(page)}?${params}`);
  }

  static async getAdminCollectionTotals() {
    return this.makeRequest("/api/admin/summary");
  }

  static async getAdminCompanies(limit = "all", direction = "desc") {
    return this.makeRequest(
      `/api/admin/companies?limit=${limit}&direction=${direction}`,
    );
  }

  static async getJetsoBlogPosts(after = null, limit = 20) {
    const params = new URLSearchParams({ limit: String(limit) });
    if (after) params.set("after", after);
    return this.makeRequest(`/api/admin/jetso-posts?${params.toString()}`);
  }

  static async getJetsoBlogPost(postId) {
    return this.makeRequest(
      `/api/admin/jetso-posts/${encodeURIComponent(postId)}`,
    );
  }

  static async createJetsoBlogPost(draft) {
    return this.makeRequest("/api/admin/jetso-posts", {
      method: "POST",
      body: JSON.stringify({ draft }),
    });
  }

  static async updateJetsoBlogPost(postId, revision, draft) {
    return this.makeRequest(
      `/api/admin/jetso-posts/${encodeURIComponent(postId)}`,
      {
        method: "PUT",
        body: JSON.stringify({ revision, draft }),
      },
    );
  }

  static async previewJetsoBlogPost(draft) {
    return this.makeRequest("/api/admin/jetso-posts/preview", {
      method: "POST",
      body: JSON.stringify({ draft }),
    });
  }

  static async publishJetsoBlogPost(postId, revision) {
    return this.makeRequest(
      `/api/admin/jetso-posts/${encodeURIComponent(postId)}/publish`,
      { method: "POST", body: JSON.stringify({ revision }) },
    );
  }

  static async unpublishJetsoBlogPost(postId, revision) {
    return this.makeRequest(
      `/api/admin/jetso-posts/${encodeURIComponent(postId)}/unpublish`,
      { method: "POST", body: JSON.stringify({ revision }) },
    );
  }

  static async archiveJetsoBlogPost(postId, revision) {
    return this.makeRequest(
      `/api/admin/jetso-posts/${encodeURIComponent(postId)}/archive`,
      { method: "POST", body: JSON.stringify({ revision }) },
    );
  }

  static async uploadJetsoBlogImage(file) {
    const formData = new FormData();
    formData.append("file", file);
    return this.makeRequest("/api/admin/jetso-posts/images", {
      method: "POST",
      body: formData,
    });
  }

  static async manageCompanyWallet(companyId, payload) {
    return this.makeRequest(`/api/admin/companies/${companyId}/manage-wallet`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  static async setCompanyGoogleLinksVerified(companyId, verified) {
    return this.makeRequest(
      `/api/admin/companies/${encodeURIComponent(companyId)}/verify-google-links`,
      {
        method: "POST",
        body: JSON.stringify({ verified }),
      },
    );
  }

  static async getAdminVouchers(limit = 100, direction = "desc") {
    return this.makeRequest(
      `/api/admin/vouchers?limit=${limit}&direction=${direction}`,
    );
  }

  static async getAdminVoucher(voucherId) {
    return this.makeRequest(`/api/admin/vouchers/${voucherId}`);
  }

  static async createAdminVoucher(voucherData) {
    return this.makeRequest("/api/admin/vouchers", {
      method: "POST",
      body: JSON.stringify(voucherData),
    });
  }

  static async updateAdminVoucher(voucherId, voucherData) {
    return this.makeRequest(`/api/admin/vouchers/${voucherId}`, {
      method: "PATCH",
      body: JSON.stringify(voucherData),
    });
  }

  static async importAdminVoucher(voucherId, { pairs, images, importKey }) {
    const formData = new FormData();
    formData.append("items", JSON.stringify(pairs.map(({ code, imageFilename }) => ({
      code, imageIndex: images.findIndex((file) => file.name === imageFilename),
    }))));
    images.forEach((file) => formData.append("images", file));
    formData.append("importKey", importKey);
    return this.makeRequest(`/api/admin/vouchers/${voucherId}/import`, {
      method: "POST",
      body: formData,
    });
  }

  static async deleteAdminVoucher(voucherId) {
    return this.makeRequest(`/api/admin/vouchers/${voucherId}`, {
      method: "DELETE",
    });
  }

  static async getAdminFlyers(limit = 100, direction = "desc") {
    return this.makeRequest(
      `/api/admin/flyers?limit=${limit}&direction=${direction}`,
    );
  }

  static async updateAdminFlyerStatus(flyerId, status) {
    return this.makeRequest(`/api/admin/flyers/${flyerId}/status`, {
      method: "POST",
      body: JSON.stringify({ status }),
    });
  }

  static async deleteAdminFlyer(flyerId) {
    return this.makeRequest(`/api/admin/flyers/${flyerId}`, {
      method: "DELETE",
    });
  }

  static async getCrmContactSummary() {
    return this.makeRequest("/api/admin/crm-contacts/summary");
  }

  static async getCrmEmailCampaigns(limit = 25) {
    return this.makeRequest(`/api/admin/crm-email-campaigns?limit=${limit}`);
  }

  static async getCrmEmailCampaign(campaignId) {
    return this.makeRequest(`/api/admin/crm-email-campaigns/${campaignId}`);
  }

  static async createCrmEmailCampaign(payload) {
    return this.makeRequest("/api/admin/crm-email-campaigns", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  // GET /api/company/me/coupons - Get reusable coupons for the current company
  static async getCompanyCouponLibrary() {
    return this.makeRequest("/api/company/me/coupons");
  }

  static async getCompanyCoupon(couponId) {
    return this.makeRequest(`/api/company/me/coupons/${encodeURIComponent(couponId)}`);
  }

  static async updateCompanyCoupon(couponId, coupon, expectedUpdatedAt) {
    return this.makeRequest(`/api/company/me/coupons/${encodeURIComponent(couponId)}`, {
      method: "PATCH",
      body: JSON.stringify({ coupon, expectedUpdatedAt }),
    });
  }

  static async deleteCompanyCoupon(couponId, expectedUpdatedAt) {
    return this.makeRequest(`/api/company/me/coupons/${encodeURIComponent(couponId)}`, {
      method: "DELETE",
      body: JSON.stringify({ expectedUpdatedAt }),
    });
  }

  static async getCompanyWallet(options = {}) {
    return this.makeRequest("/api/payment/wallet", options);
  }

  static async createKpayOrder(payload, options = {}) {
    return this.makeRequest("/api/payment/kpay/orders", {
      ...options,
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  static async listKpayOrders(cursor, options = {}) {
    const query = cursor ? `?${new URLSearchParams({ cursor })}` : "";
    return this.makeRequest(`/api/payment/kpay/orders${query}`, options);
  }

  static async resumeKpayOrder(paymentId, options = {}) {
    return this.makeRequest(`/api/payment/kpay/orders/${encodeURIComponent(paymentId)}/resume`, {
      ...options,
      method: "POST",
    });
  }

  static async getKpayOrder(paymentId, options = {}) {
    const { reconcile, ...requestOptions } = options;
    const path = `/api/payment/kpay/orders/${encodeURIComponent(paymentId)}`;
    return this.makeRequest(reconcile ? `${path}/reconcile` : path, {
      ...requestOptions,
      ...(reconcile ? { method: "POST" } : {}),
    });
  }

  static async getWalletTransactions(limit = 20, offset = 0, type = null, options = {}) {
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    });

    if (type) {
      params.set("type", type);
    }

    return this.makeRequest(`/api/payment/transactions?${params.toString()}`, options);
  }

  static async purchaseCompanyBundle(bundleCode) {
    return this.makeRequest("/api/payment/purchase-bundle", {
      method: "POST",
      body: JSON.stringify({ bundleCode }),
    });
  }

  static async submitCreditRequest(data) {
    return this.makeRequest("/api/payment/credit-request", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  static async getCreditRequests(status) {
    const params = new URLSearchParams();
    if (status) params.set("status", status);

    return this.makeRequest(`/api/admin/credit-requests?${params.toString()}`);
  }

  static async getAdminCouponClaims({ limit = 50, cursor = "" } = {}) {
    const params = new URLSearchParams({ limit: String(limit) });

    if (cursor) {
      params.set("cursor", cursor);
    }

    return this.makeRequest(`/api/admin/coupon-claims?${params.toString()}`);
  }

  static async getCompanyCouponClaims({ limit = 20, cursor = "" } = {}) {
    const params = new URLSearchParams({ limit: String(limit) });

    if (cursor) {
      params.set("cursor", cursor);
    }

    return this.makeRequest(`/api/coupon/company-claims?${params.toString()}`);
  }

  static async getCampaignCouponEngagement(flyerIds) {
    const params = new URLSearchParams({ flyerIds: flyerIds.join(",") });
    return this.makeRequest(`/api/coupon/campaign-engagement?${params}`);
  }

  static async getAdminVoucherRedemptions({ limit = 50, cursor = "" } = {}) {
    const params = new URLSearchParams({ limit: String(limit) });

    if (cursor) {
      params.set("cursor", cursor);
    }

    return this.makeRequest(
      `/api/admin/voucher-redemptions?${params.toString()}`,
    );
  }

  static async grantCreditRequest(id) {
    return this.makeRequest(`/api/admin/credit-requests/${id}/grant`, {
      method: "POST",
    });
  }

  // POST /api/file - Upload file/image
  static async uploadFile(file, category = "general") {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("category", category);

    return this.makeRequest("/api/file", {
      method: "POST",
      body: formData,
    });
  }

  // POST /api/leaflet - Generate leaflet
  static async generateLeaflet(leafletData, options = {}) {
    const formData = new FormData();

    const userQuery = `${leafletData.flyerPrompts || ""}`.trim();

    if (!userQuery) {
      throw new Error("Context/Prompts is required");
    }

    const normalizedResolution = normalizeLeafletResolution(leafletData.resolution);

    formData.append("user_query", userQuery);
    formData.append("aspect_ratio", leafletData.aspectRatio || "1:1");
    formData.append("resolution", normalizedResolution);

    const colorPalette = [leafletData.primaryColor, leafletData.secondaryColor]
      .map((color) => `${color || ""}`.trim())
      .filter((color) => HEX_COLOR_REGEX.test(color));

    colorPalette.forEach((color) => {
      formData.append("color_palette", color);
    });

    const typographyMap = normalizeTypographyMap(leafletData.typography);

    if (Object.keys(typographyMap).length > 0) {
      formData.append("typography", JSON.stringify(typographyMap));
    }

    if (leafletData.brandVoice) {
      formData.append("brand_voice", leafletData.brandVoice);
    }

    if (leafletData.logoImage && leafletData.logoImage.file) {
      formData.append("logos", leafletData.logoImage.file);
    } else {
      const companyIcon = await ApiService.getCurrentCompanyIconFile(
        options.company || leafletData.company || ApiService.getCurrentCompany(),
      );
      if (companyIcon) {
        formData.append("logos", companyIcon);
      }
    }

    if (leafletData.referenceFlyer && leafletData.referenceFlyer.file) {
      formData.append("reference_images", leafletData.referenceFlyer.file);
    }

    if (leafletData.productPhoto && leafletData.productPhoto.length > 0) {
      leafletData.productPhoto.forEach((photo, index) => {
        if (photo?.file) {
          formData.append("reference_images", photo.file);
          return;
        }

        if (isFile(photo)) {
          formData.append("reference_images", photo, `product_${index}`);
        }
      });
    }

    const response = await fetch(LEAFLET_GENERATE_API_URL, {
      method: "POST",
      body: formData,
    });

    if (!response.ok) {
      let errorMessage = `API Error: ${response.status} ${response.statusText}`;

      try {
        const errorPayload = await response.json();
        errorMessage = errorPayload?.detail || errorPayload?.message || errorMessage;
      } catch (_error) {
        // Ignore non-JSON error payloads and keep the default message.
      }

      throw new Error(errorMessage);
    }

    const result = await response.json();
    const generatedUrls = Array.isArray(result?.images)
      ? result.images.map((image) => image?.url).filter(Boolean)
      : [];

    if (generatedUrls.length > 0) {
      return {
        flyer_output_path: generatedUrls[0],
        ...result,
      };
    }

    return result;
  }

  static async consumeLeafletTokens(payload) {
    return this.makeRequest("/api/flyer/leaflet/consume-tokens", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  static async deductTokens(payload) {
    return this.makeRequest("/api/payment/deduct-tokens", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  // Helper method to upload only file fields and return their URLs
  static async uploadFilesFromData(data) {
    // Extract only file-related fields
    const fileFields = {
      coverPhoto: data.coverPhoto,
      backgroundPhoto: data.backgroundPhoto,
      referenceLayer: data.referenceLayer,
      productPhotos: data.productPhotos,
      productPhoto: data.productPhoto,
      images: data.images,
      couponFile: data.couponFile,
      qrCodeImage: data.qrCodeImage,
      barcodeImage: data.barcodeImage,
    };

    // Remove undefined/null fields
    const filesToUpload = Object.fromEntries(
      Object.entries(fileFields).filter(([_, value]) => value != null),
    );

    if (Object.keys(filesToUpload).length === 0) {
      return {}; // No files to upload
    }

    // Process single file field
    const processFileField = async (key, value) => {
      if (!value) return null;

      let fileToUpload = null;

      if (isFile(value)) {
        fileToUpload = value;
      } else if (isDataUrl(value)) {
        fileToUpload = dataUrlToFile(value, `${key}_${Date.now()}.png`);
      } else if (isBlobUrl(value)) {
        fileToUpload = await blobUrlToFile(value, `${key}_${Date.now()}`);
      } else if (typeof value === "object" && value.file) {
        // Handle objects with file property (like from Step1Content)
        if (isFile(value.file)) {
          fileToUpload = value.file;
        } else if (isDataUrl(value.preview)) {
          fileToUpload = dataUrlToFile(
            value.preview,
            value.name || `${key}_${Date.now()}.png`,
          );
        } else if (isBlobUrl(value.preview)) {
          fileToUpload = await blobUrlToFile(
            value.preview,
            value.name || `${key}_${Date.now()}`,
          );
        }
      }

      if (fileToUpload) {
        try {
          const uploadResponse = await this.uploadFile(fileToUpload, key);
          if (!uploadResponse.success || !uploadResponse.url) {
            throw new Error(uploadResponse.message || `Failed to upload ${key}`);
          }

          return uploadResponse.url;
        } catch (error) {
          console.error(`Failed to upload ${key}:`, error);
          throw new Error(`Failed to upload ${key}: ${error.message}`);
        }
      }

      return null;
    };

    // Process array of files
    const processFileArray = async (key, array) => {
      if (!Array.isArray(array)) return null;

      const uploadPromises = array.map(async (item, index) => {
        const result = await processFileField(`${key}_${index}`, item);
        return result;
      });

      const results = await Promise.all(uploadPromises);
      return results.filter((url) => url !== null); // Remove failed uploads
    };

    const uploadedUrls = {};

    // Upload each file field
    for (const [key, value] of Object.entries(filesToUpload)) {
      if (Array.isArray(value)) {
        const urls = await processFileArray(key, value);
        if (urls.length > 0) {
          uploadedUrls[key] = urls;
        }
      } else {
        const url = await processFileField(key, value);
        if (url) {
          uploadedUrls[key] = url;
        }
      }
    }

    return uploadedUrls; // Return only the uploaded URLs
  }

  // Helper method to prepare file data for upload
  static async uploadFileFromInput(file, category = "general") {
    // Direct file upload using FormData - no need for base64 conversion
    return this.uploadFile(file, category);
  }
}

export default ApiService;
