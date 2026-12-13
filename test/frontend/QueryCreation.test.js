import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { toast } from "react-toastify";
import Flyer from "../../src/pages/Flyer/Flyer";
import QueryCreation from "../../src/pages/Flyer/FlyerCreation/Query";
import ApiService from "../../src/services/ApiService";

const mockT = (key) => key;
jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: mockT }) }));
jest.mock("react-toastify", () => ({ toast: { error: jest.fn() } }));
jest.mock("../../src/utils/AuthUtil", () => ({ isSuperAdmin: () => false }));
jest.mock("../../src/services/ApiService", () => ({
  __esModule: true,
  default: {
    getCompanyWallet: jest.fn(), generateLeaflet: jest.fn(), consumeLeafletTokens: jest.fn(),
    uploadFilesFromData: jest.fn(), createFlyer: jest.fn(),
  },
}));
jest.mock("../../src/components/Flyer/TargetBudget", () => ({ data }) => (
  <div>budget: {data.coverPhoto}</div>
));
jest.mock("../../src/pages/Wallet/CreditRequestModal", () => () => null);

beforeEach(() => {
  jest.clearAllMocks();
  URL.createObjectURL = jest.fn(() => "blob:survey-preview");
  URL.revokeObjectURL = jest.fn();
  ApiService.getCompanyWallet.mockResolvedValue({
    success: true, data: { balance: 2, dailyFreeAttemptsRemaining: 0 },
  });
  ApiService.generateLeaflet.mockResolvedValue({ images: [{ url: "https://example.com/survey.png" }] });
  ApiService.consumeLeafletTokens.mockResolvedValue({ success: true, data: { usedFreeAttempt: false } });
  ApiService.uploadFilesFromData.mockResolvedValue({ coverPhoto: "https://example.com/uploaded-survey.png" });
  ApiService.createFlyer.mockResolvedValue({ success: true });
});

function renderFlow(path = "/flyer/create/query") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/flyer" element={<Flyer />} />
        <Route path="/flyer/create/query" element={<QueryCreation />} />
      </Routes>
    </MemoryRouter>,
  );
}

const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const next = () => fireEvent.click(screen.getByRole("button", { name: "creation.next" }));

function enterCopy() {
  change("leafletPro.copyLine", "Neighbourhood survey");
  change("leafletPro.adContent", "Tell us what you think");
}

function enterQuestion() {
  change("queryStep2.questionType", "text-input");
  change("queryStep2.questionLabel", "What would you change?");
}

test("Survey validates questions before spending tokens, then publishes from Target & Budget with no coupon payload", async () => {
  renderFlow();
  expect(await screen.findByText("leafletCreation.tokenIndicatorBalance")).toBeInTheDocument();
  expect(screen.getByText("leafletCreation.tokenIndicatorReady")).toBeInTheDocument();
  expect(screen.getByLabelText("leafletPro.resolution")).toHaveValue("2K");
  expect(screen.getByText("creation.surveyQuestions")).toBeInTheDocument();
  expect(screen.queryByText("flyerContent.optionalCoupon")).not.toBeInTheDocument();
  enterCopy();
  change("leafletPro.prompts", "A cover for a community survey");
  next();
  expect(toast.error).toHaveBeenCalledWith("flyerContent.invalidSurveyQuestions");
  expect(ApiService.generateLeaflet).not.toHaveBeenCalled();

  enterQuestion();
  next();
  await screen.findByText("budget: https://example.com/survey.png");
  expect(ApiService.consumeLeafletTokens).toHaveBeenCalledWith({
    resolution: "2K", flyerOutputPath: "https://example.com/survey.png",
  });
  fireEvent.click(screen.getByRole("button", { name: "creation.back" }));
  expect(screen.getByLabelText("queryStep2.questionLabel")).toHaveValue("What would you change?");
  next();
  await screen.findByText("budget: https://example.com/survey.png");
  expect(ApiService.generateLeaflet).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "creation.proceedToCoupon" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "flyerContent.publish" }));
  await waitFor(() => expect(ApiService.createFlyer).toHaveBeenCalledTimes(1));
  const [{ type, data }] = ApiService.createFlyer.mock.calls[0];
  expect(type).toBe("query");
  expect(data.questions).toEqual([{
    id: 1, type: "text-input", question: "What would you change?", answers: [""],
  }]);
  expect(data).not.toHaveProperty("coupon");
  expect(data).not.toHaveProperty("coupons");
});

test("Survey direct upload keeps the cover and questions on return without re-uploading", async () => {
  renderFlow("/flyer");
  userEvent.upload(screen.getByLabelText("flyerPage.surveyTitle: flyerPage.leafletSecondary"), new File(["first"], "first.png", { type: "image/png" }));
  expect(screen.getByText("first.png")).toBeInTheDocument();
  expect(screen.getByAltText("flyerContent.preview")).toBeInTheDocument();
  expect(screen.queryByLabelText("leafletPro.prompts")).not.toBeInTheDocument();
  enterCopy();
  enterQuestion();

  next();
  await screen.findByText("budget: https://example.com/uploaded-survey.png");
  fireEvent.click(screen.getByRole("button", { name: "creation.back" }));
  expect(screen.getByLabelText("queryStep2.questionLabel")).toHaveValue("What would you change?");
  expect(screen.getByText("1. What would you change?")).toBeInTheDocument();
  expect(screen.getByText("first.png")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "flyerPage.leafletSecondary" })).not.toBeInTheDocument();
  next();
  await screen.findByText("budget: https://example.com/uploaded-survey.png");
  expect(ApiService.uploadFilesFromData).toHaveBeenCalledTimes(1);
  expect(ApiService.generateLeaflet).not.toHaveBeenCalled();
  expect(ApiService.consumeLeafletTokens).not.toHaveBeenCalled();
});
