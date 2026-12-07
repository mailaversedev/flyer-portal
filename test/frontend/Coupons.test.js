import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import Coupons from "../../src/pages/Coupons/Coupons";
import CouponEdit from "../../src/pages/Coupons/CouponEdit";
import ApiService from "../../src/services/ApiService";

jest.mock("react-i18next", () => {
  const t = (key) => key;
  return { useTranslation: () => ({ t }) };
});
jest.mock("../../src/services/ApiService", () => ({
  __esModule: true,
  default: {
    getCurrentCompany: jest.fn(() => ({})),
    getCompanyCouponLibrary: jest.fn(),
    getCompanyCoupon: jest.fn(),
    updateCompanyCoupon: jest.fn(),
    deleteCompanyCoupon: jest.fn(),
    uploadFilesFromData: jest.fn(),
  },
}));
jest.mock("../../src/utils/AuthUtil", () => ({ isSuperAdmin: () => false }));

const coupon = {
  id: "coupon-1", couponType: "fixed", discountValue: "10",
  termsConditions: "Original terms", updatedAt: "rev1", quantity: 3,
};

function renderApp(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/coupons" element={<Coupons />} />
        <Route path="/coupons/:couponId/edit" element={<CouponEdit />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  ApiService.getCompanyCouponLibrary.mockResolvedValue({ success: true, data: [coupon] });
  ApiService.getCompanyCoupon.mockResolvedValue({ success: true, data: coupon });
  ApiService.updateCompanyCoupon.mockResolvedValue({ success: true, data: coupon });
  ApiService.deleteCompanyCoupon.mockResolvedValue({ success: true });
  ApiService.uploadFilesFromData.mockResolvedValue({});
});

test("confirms before deleting without opening the editable row", async () => {
  const confirm = jest.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  renderApp("/coupons");
  const button = await screen.findByRole("button", { name: "couponLibraryPage.delete" });
  fireEvent.click(button);
  expect(ApiService.deleteCompanyCoupon).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(ApiService.deleteCompanyCoupon).toHaveBeenCalledWith("coupon-1", "rev1"));
  expect(await screen.findByText("couponLibraryPage.empty")).toBeTruthy();
  expect(ApiService.getCompanyCoupon).not.toHaveBeenCalled();
  confirm.mockRestore();
});

test("displays linked-coupon errors without hiding the list", async () => {
  const confirm = jest.spyOn(window, "confirm").mockReturnValue(true);
  const error = new Error("linked");
  error.code = "COUPON_LINKED";
  ApiService.deleteCompanyCoupon.mockRejectedValue(error);
  renderApp("/coupons");
  fireEvent.click(await screen.findByRole("button", { name: "couponLibraryPage.delete" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("couponLibraryPage.deleteLinked");
  expect(screen.getByText("Original terms")).toBeTruthy();
  expect(screen.getByRole("button", { name: "couponLibraryPage.delete" })).not.toBeDisabled();
  confirm.mockRestore();
});

test("opens an edit page and saves coupon fields", async () => {
  renderApp("/coupons");
  const terms = await screen.findByRole("cell", { name: "Original terms" });
  expect(screen.queryByText("couponLibraryPage.editCoupon")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "HK$10" })).toHaveAttribute("href", "/coupons/coupon-1/edit");
  fireEvent.click(terms);
  expect(await screen.findByDisplayValue("Original terms")).toBeTruthy();
  expect(screen.queryByText("couponBuilder.savedCoupons")).toBeNull();
  fireEvent.change(screen.getByDisplayValue("Original terms"), { target: { value: "New terms" } });
  fireEvent.change(screen.getByDisplayValue("10"), { target: { value: "20" } });
  fireEvent.click(screen.getByRole("button", { name: "couponLibraryPage.save" }));
  await waitFor(() => expect(ApiService.updateCompanyCoupon).toHaveBeenCalledWith(
    "coupon-1",
    expect.objectContaining({ termsConditions: "New terms", discountValue: "20", quantity: 3 }),
    "rev1",
  ));
  expect(await screen.findByText("couponLibraryPage.title")).toBeTruthy();
});

test("save failures remain visible without discarding changes", async () => {
  ApiService.updateCompanyCoupon.mockRejectedValue(new Error("Coupon changed"));
  renderApp("/coupons/coupon-1/edit");
  fireEvent.change(await screen.findByDisplayValue("Original terms"), { target: { value: "Unsaved" } });
  fireEvent.click(screen.getByRole("button", { name: "couponLibraryPage.save" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Coupon changed");
  expect(screen.getByDisplayValue("Unsaved")).toBeTruthy();
});

test("preserves existing assets and submits newly uploaded assets", async () => {
  ApiService.getCompanyCoupon.mockResolvedValue({
    success: true,
    data: { ...coupon, couponFile: "https://example.com/coupon.png", qrCodeImage: "https://example.com/qr.png" },
  });
  ApiService.uploadFilesFromData.mockResolvedValue({ qrCodeImage: "https://example.com/new-qr.png" });
  renderApp("/coupons/coupon-1/edit");
  expect(await screen.findByDisplayValue("Original terms")).toBeTruthy();
  expect(screen.getByDisplayValue("10").disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "couponLibraryPage.save" }));
  await waitFor(() => expect(ApiService.updateCompanyCoupon).toHaveBeenCalledWith(
    "coupon-1",
    expect.objectContaining({
      couponFile: "https://example.com/coupon.png",
      qrCodeImage: "https://example.com/new-qr.png",
    }),
    "rev1",
  ));
});

test("load errors and cancellation are handled", async () => {
  ApiService.getCompanyCoupon.mockRejectedValue(new Error("Not found"));
  renderApp("/coupons/coupon-1/edit");
  expect((await screen.findByRole("alert")).textContent).toBe("Not found");
  fireEvent.click(screen.getByRole("link", { name: "couponLibraryPage.cancel" }));
  expect(await screen.findByText("couponLibraryPage.title")).toBeTruthy();
});
