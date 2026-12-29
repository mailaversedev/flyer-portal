import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import LeafletCreation from "../../src/pages/Flyer/FlyerCreation/Leaflet";
import ApiService from "../../src/services/ApiService";
import { isSuperAdmin } from "../../src/utils/AuthUtil";

const mockT = (key) => key;
jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: mockT }) }));
jest.mock("react-toastify", () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock("../../src/utils/AuthUtil", () => ({ isSuperAdmin: jest.fn() }));
jest.mock("../../src/services/ApiService", () => ({
  __esModule: true,
  default: {
    getCompanyWallet: jest.fn(), generateLeaflet: jest.fn(), consumeLeafletTokens: jest.fn(),
    uploadFilesFromData: jest.fn(), createFlyer: jest.fn(), getAdminCompanies: jest.fn(),
    getFlyerById: jest.fn(), getDistricts: jest.fn(), updateFlyer: jest.fn(),
  },
}));
jest.mock("../../src/components/Flyer/TargetBudget", () => (props) => (
  <div>
    <span>budget: {props.data.coverPhoto}</span>
    <button type="button" onClick={() => props.onUpdate({
      targetBudget: { ...props.data.targetBudget, noReward: true },
    })}>no reward</button>
  </div>
));
jest.mock("../../src/components/Flyer/CouponBuilder", () => ({ onUpdate }) => (
  <div>
    coupon builder
    <button onClick={() => onUpdate({ coupons: [{ couponType: "percentage", discountValue: "20" }] })}>draft coupon</button>
  </div>
));
jest.mock("../../src/components/Flyer/ProductAttachmentBuilder", () => ({ onUpdate }) => (
  <div>
    product builder
    <button
      onClick={() =>
        onUpdate({
          products: [{ sourceProductId: "prod-1", quantity: "15", termsConditions: "Show QR" }],
        })
      }
    >
      draft product
    </button>
  </div>
));
jest.mock("../../src/pages/Wallet/CreditRequestModal", () => () => <div>credit request</div>);

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  isSuperAdmin.mockReturnValue(true);
  ApiService.getAdminCompanies.mockResolvedValue({ success: true, data: [] });
  ApiService.getCompanyWallet.mockResolvedValue({
    success: true, data: { balance: 10, dailyFreeAttemptsRemaining: 1 },
  });
  ApiService.generateLeaflet.mockResolvedValue({ images: [{ url: "https://example.com/read.png" }] });
  ApiService.uploadFilesFromData.mockResolvedValue({});
  ApiService.createFlyer.mockResolvedValue({ success: true });
  ApiService.getDistricts.mockResolvedValue({ success: true, data: [] });
});

function renderFlow(entry = "/flyer/create/leaflet") {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/flyer/create/leaflet" element={<LeafletCreation />} />
        <Route path="/flyer/edit/leaflet/:flyerId" element={<LeafletCreation />} />
        <Route path="/flyer" element={<div>flyer list</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

test("Read still uses shared Pro defaults and proceeds through targeting and coupons", async () => {
  renderFlow();
  expect(screen.getByText("leafletCreation.tokenIndicatorTitle")).toBeInTheDocument();
  await waitFor(() => expect(ApiService.getAdminCompanies).toHaveBeenCalled());
  expect(screen.getByLabelText("leafletPro.aspectRatio")).toHaveValue("4:5");
  expect(screen.getByLabelText("leafletPro.resolution")).toHaveValue("2K");
  fireEvent.change(screen.getByLabelText("leafletPro.copyLine"), { target: { value: "Read title" } });
  fireEvent.change(screen.getByLabelText("leafletPro.adContent"), { target: { value: "Read content" } });
  fireEvent.change(screen.getByLabelText("leafletPro.prompts"), { target: { value: "Read flyer design" } });
  fireEvent.click(screen.getByRole("button", { name: "creation.next" }));
  await screen.findByText("budget: https://example.com/read.png");
  expect(ApiService.generateLeaflet).toHaveBeenCalledWith(expect.objectContaining({
    aspectRatio: "4:5", resolution: "2K", header: "Read title", adContent: "Read content",
  }), expect.any(Object));
  fireEvent.click(screen.getByRole("button", { name: "no reward" }));
  fireEvent.click(screen.getByRole("button", { name: "creation.next" }));
  fireEvent.click(screen.getByRole("button", { name: /flyerAttachment\.withCouponTitle/ }));
  expect(screen.getByText("coupon builder")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "draft coupon" }));
  fireEvent.click(screen.getByRole("button", { name: "flyerContent.publish" }));
  await screen.findByText("flyer list");
  expect(ApiService.createFlyer).toHaveBeenCalledWith(expect.objectContaining({
    type: "leaflet",
    data: expect.objectContaining({
      attachmentType: "coupon",
      coupons: [{ couponType: "percentage", discountValue: "20" }],
      products: [],
    }),
  }));
});

test("Read direct upload supports selecting Products/Packages attachment", async () => {
  const file = new File(["image"], "read.png", { type: "image/png" });
  ApiService.uploadFilesFromData.mockResolvedValueOnce({ coverPhoto: "https://example.com/uploaded-read.png" });
  renderFlow({
    pathname: "/flyer/create/leaflet",
    state: { uploadedFile: file },
  });
  fireEvent.change(screen.getByLabelText("leafletPro.copyLine"), { target: { value: "Read title" } });
  fireEvent.change(screen.getByLabelText("leafletPro.adContent"), { target: { value: "Read content" } });
  fireEvent.click(screen.getByRole("button", { name: "creation.next" }));
  await screen.findByText("budget: https://example.com/uploaded-read.png");
  fireEvent.click(screen.getByRole("button", { name: "no reward" }));
  fireEvent.click(screen.getByRole("button", { name: "creation.next" }));
  fireEvent.click(screen.getByRole("button", { name: /flyerAttachment\.withProductTitle/ }));
  expect(screen.getByText("product builder")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "draft product" }));
  fireEvent.click(screen.getByRole("button", { name: "flyerContent.publish" }));
  await screen.findByText("flyer list");
  expect(ApiService.createFlyer).toHaveBeenCalledWith(expect.objectContaining({
    type: "leaflet",
    data: expect.objectContaining({
      attachmentType: "product",
      coupons: [],
      products: [{ sourceProductId: "prod-1", quantity: 15, termsConditions: "Show QR" }],
    }),
  }));
});

test("Read direct upload starts at content and Publish without coupon discards the coupon draft", async () => {
  const file = new File(["image"], "read.png", { type: "image/png" });
  ApiService.uploadFilesFromData.mockResolvedValueOnce({ coverPhoto: "https://example.com/uploaded-read.png" });
  renderFlow({
    pathname: "/flyer/create/leaflet",
    state: { uploadedFile: file },
  });
  expect(screen.getByText("read.png")).toBeInTheDocument();
  expect(screen.queryByLabelText("leafletPro.prompts")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("leafletPro.copyLine"), { target: { value: "Read title" } });
  fireEvent.change(screen.getByLabelText("leafletPro.adContent"), { target: { value: "Read content" } });
  fireEvent.click(screen.getByRole("button", { name: "creation.next" }));
  await screen.findByText("budget: https://example.com/uploaded-read.png");
  expect(ApiService.generateLeaflet).not.toHaveBeenCalled();
  expect(ApiService.consumeLeafletTokens).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "no reward" }));
  fireEvent.click(screen.getByRole("button", { name: "creation.next" }));
  fireEvent.click(screen.getByRole("button", { name: /flyerAttachment\.withCouponTitle/ }));
  fireEvent.click(screen.getByRole("button", { name: "draft coupon" }));
  fireEvent.click(screen.getByRole("button", { name: "creation.back" }));
  fireEvent.click(screen.getByRole("button", { name: /flyerAttachment\.nothingTitle/ }));
  await screen.findByText("flyer list");
  expect(ApiService.uploadFilesFromData).toHaveBeenCalledWith({ coverPhoto: file });
  expect(ApiService.uploadFilesFromData).not.toHaveBeenCalledWith(expect.objectContaining({ couponFile: expect.anything() }));
  expect(ApiService.createFlyer).toHaveBeenCalledWith(expect.objectContaining({
    type: "leaflet",
    data: expect.objectContaining({
      attachmentType: "none",
      coverPhoto: "https://example.com/uploaded-read.png",
      coupons: [],
      coupon: {},
      products: [],
    }),
  }));
});

test("Read editing remains asset-locked instead of mounting Pro generation controls", async () => {
  ApiService.getFlyerById.mockResolvedValue({
    success: true, data: { type: "leaflet", header: "Existing read", adContent: "Existing copy" },
  });

  renderFlow("/flyer/edit/leaflet/read-id");
  await screen.findByText("creation.assetLocked");
  expect(screen.queryByLabelText("leafletPro.prompts")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("leafletPro.resolution")).not.toBeInTheDocument();
});

test("Read edit preserves all-district targeting on save", async () => {
  ApiService.getFlyerById.mockResolvedValue({
    success: true,
    data: { type: "leaflet", header: "Existing read", targetBudget: { district: "ALL_DISTRICTS" } },
  });
  ApiService.updateFlyer.mockResolvedValue({ success: true });
  renderFlow("/flyer/edit/leaflet/read-id");
  await screen.findByText("creation.assetLocked");
  const district = screen.getByLabelText("targetBudget.district");
  await waitFor(() => expect(district).toHaveValue("ALL_DISTRICTS"));
  fireEvent.click(screen.getByRole("button", { name: "creation.saveChanges" }));
  await waitFor(() => expect(ApiService.updateFlyer).toHaveBeenCalledWith(
    "read-id",
    expect.objectContaining({ targetBudget: expect.objectContaining({ district: "ALL_DISTRICTS" }) }),
  ));
});

test.each([
  ["default creation time", "2020-01-01T00:00:00.000Z", false],
  ["actual schedule", "2020-02-01T00:00:00.000Z", true],
])("Read edit displays %s appropriately", async (_name, scheduledAt, hasSchedule) => {
  ApiService.getFlyerById.mockResolvedValue({
    success: true,
    data: {
      type: "leaflet",
      header: "Existing read",
      createdAt: "2020-01-01T00:00:00.000Z",
      scheduledAt,
    },
  });
  renderFlow("/flyer/edit/leaflet/read-id");
  await screen.findByText("creation.assetLocked");
  const input = document.querySelector('input[type="datetime-local"]');
  expect(input).not.toBeNull();
  expect(Boolean(input.value)).toBe(hasSchedule);
});
