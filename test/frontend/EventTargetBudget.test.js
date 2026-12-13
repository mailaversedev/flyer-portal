import React, { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import TargetBudget from "../../src/components/Flyer/TargetBudget";
import ApiService from "../../src/services/ApiService";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key) => key, i18n: { language: "en" } }),
}));
jest.mock("../../src/utils/AuthUtil", () => ({ isSuperAdmin: () => true }));
jest.mock("../../src/services/ApiService", () => ({
  __esModule: true,
  default: {
    getDistricts: jest.fn(),
    getBuildings: jest.fn(),
    getCurrentCompany: () => null,
  },
}));
jest.mock("../../src/components/Flyer/FlyerPreview", () => () => null);

beforeEach(() => {
  jest.clearAllMocks();
  ApiService.getDistricts.mockResolvedValue({ success: true, data: ["Wan Chai"] });
  ApiService.getBuildings.mockResolvedValue({
    success: true, data: { features: [{ properties: { ADDRESS_E: "Test Building" } }] },
  });
});

test("direct upload merchant search updates the selected company", async () => {
  const onUpdate = jest.fn();
  render(<TargetBudget data={{}} onUpdate={onUpdate} isDirectUpload isSuperAdminUser
    merchantOptions={[{ id: "shop-1", companyDisplayName: "Example Shop" }]} />);
  const input = screen.getByLabelText("common.merchant");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "shop" } });
  fireEvent.click(screen.getByRole("option", { name: "Example Shop" }));
  expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ companyId: "shop-1" }));
  await screen.findByRole("option", { name: "Wan Chai" });
});

test("event rewards toggle enables a platform-funded budget and QR confirmation", async () => {
  function Form() {
    const [data, setData] = useState({
      timezone: "UTC", confirmationRequired: false,
      targetBudget: { noReward: true },
    });

    return <>
      <TargetBudget data={data} onUpdate={setData} isEvent />
      <output data-testid="data">{JSON.stringify(data)}</output>
    </>;
  }
  render(<Form />);
  await screen.findByRole("option", { name: "Wan Chai" });
  expect(screen.queryByText("targetBudget.budgetHkd")).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("eventCreation.enableRewards"));
  expect(screen.getByText("targetBudget.budgetHkd")).toBeInTheDocument();
  expect(screen.queryByText("targetBudget.payment")).not.toBeInTheDocument();
  const data = JSON.parse(screen.getByTestId("data").textContent);
  expect(data.eventRewardsEnabled).toBe(true);
  expect(data.confirmationRequired).toBe(true);
  expect(data.targetBudget.budget).toBe(500);
});

test("district starts empty and selecting all clears the building without fetching all buildings", async () => {
  function Form() {
    const [data, setData] = useState({
      district: "Legacy district",
      propertyEstate: "Legacy building",
      targetBudget: { district: "", propertyEstate: "" },
    });
    return <>
      <TargetBudget data={data} onUpdate={setData} isEvent />
      <output data-testid="data">{JSON.stringify(data)}</output>
    </>;
  }
  render(<Form />);
  const district = screen.getByDisplayValue("qrGeneration.pleaseSelect");
  expect(district).toHaveValue("");
  expect(ApiService.getBuildings).not.toHaveBeenCalled();

  await screen.findByRole("option", { name: "Wan Chai" });
  fireEvent.change(district, { target: { value: "Wan Chai" } });
  await screen.findByRole("option", { name: "Test Building" });
  await waitFor(() => expect(screen.getByText("targetBudget.selectBuilding").closest("select")).toBeEnabled());
  fireEvent.change(screen.getByText("targetBudget.selectBuilding").closest("select"), {
    target: { value: "Test Building" },
  });
  expect(JSON.parse(screen.getByTestId("data").textContent).targetBudget.propertyEstate).toBe("Test Building");

  fireEvent.change(district, { target: { value: "ALL_DISTRICTS" } });
  const targetBudget = JSON.parse(screen.getByTestId("data").textContent).targetBudget;
  expect(targetBudget.district).toBe("ALL_DISTRICTS");
  expect(targetBudget.propertyEstate).toBe("");
  expect(screen.getByText("targetBudget.allDistrictsNoBuilding").closest("select")).toBeDisabled();
  expect(ApiService.getBuildings).toHaveBeenCalledTimes(1);
});
