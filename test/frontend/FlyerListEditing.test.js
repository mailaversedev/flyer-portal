import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router";
import CampaignTable from "../../src/components/Dashboard/CampaignTable";
import { PlatformAdminFlyersTable } from "../../src/components/PlatformAdmin/PlatformAdminFlyersTable";

jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const LocationMarker = () => {
  const { pathname, state } = useLocation();
  return <output>{pathname}{state?.fromPlatformAdmin && " (admin)"}</output>;
};

const renderList = (list) => render(
  <MemoryRouter initialEntries={["/list"]}>
    {list}
    <LocationMarker />
  </MemoryRouter>,
);

test("dashboard edits from a data cell and leaves rows without an editor inert", () => {
  renderList(
    <CampaignTable campaignData={[
      { id: "offer", adTitle: "Offer", adType: "Leaflet", status: "Live" },
      { id: "survey", adTitle: "Survey", adType: "Query", status: "Live" },
    ]} />,
  );
  const surveyRow = screen.getByText("Survey").closest("tr");
  expect(within(surveyRow).queryByRole("link")).not.toBeInTheDocument();
  fireEvent.click(within(surveyRow).getByText("Query"));
  expect(screen.getByRole("status")).toHaveTextContent("/list");

  const offerRow = screen.getByRole("link", { name: "Offer" }).closest("tr");
  expect(within(offerRow).queryByRole("button", { name: /edit/i })).not.toBeInTheDocument();
  expect(within(offerRow).getByRole("button", { name: "Download" })).toBeInTheDocument();
  fireEvent.click(within(offerRow).getByText("Leaflet"));
  expect(screen.getByRole("status")).toHaveTextContent("/flyer/edit/leaflet/offer");
});

test("admin status and delete controls don't open the editor; Enter on the title does", () => {
  const onUpdateFlyerStatus = jest.fn();
  const onDeleteFlyer = jest.fn();
  renderList(<PlatformAdminFlyersTable
    flyers={[{ id: "event", header: "Event flyer", type: "event", status: "active" }]}
    t={(key) => key}
    onUpdateFlyerStatus={onUpdateFlyerStatus}
    onDeleteFlyer={onDeleteFlyer}
  />);
  expect(screen.queryByRole("button", { name: /edit/i })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "adminPage.markInactive" }));
  fireEvent.click(screen.getByRole("button", { name: "adminPage.deleteFlyer" }));
  expect(onUpdateFlyerStatus).toHaveBeenCalledWith("event", "inactive");
  expect(onDeleteFlyer).toHaveBeenCalledWith(expect.objectContaining({ id: "event" }));
  expect(screen.getByRole("status")).toHaveTextContent("/list");

  screen.getByRole("link", { name: "Event flyer" }).focus();
  userEvent.keyboard("{Enter}");
  expect(screen.getByRole("status")).toHaveTextContent("/flyer/edit/event/event (admin)");
});
