import React, { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import MerchantSelect from "../../src/components/MerchantSelect";

jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const options = [
  { value: "a", label: "Alpha Market" },
  { value: "b", label: "Beta Shop" },
];

function Example({ initial = "a", disabled = false, onChange = () => {} }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label htmlFor="merchant">Merchant</label>
      <MerchantSelect id="merchant" value={value} options={options} disabled={disabled}
        emptyLabel="No merchant" onChange={(next) => { setValue(next); onChange(next); }} />
      <output data-testid="value">{value}</output>
    </>
  );
}

test("filters case-insensitively and only changes the value when an option is selected", () => {
  render(<Example />);
  const input = screen.getByRole("combobox", { name: "Merchant" });
  expect(input).toHaveValue("Alpha Market");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "SHOP" } });
  expect(screen.queryByRole("option", { name: "Alpha Market" })).not.toBeInTheDocument();
  expect(screen.getByTestId("value")).toHaveTextContent("a");
  fireEvent.click(screen.getByRole("option", { name: "Beta Shop" }));
  expect(input).toHaveValue("Beta Shop");
  expect(screen.getByTestId("value")).toHaveTextContent("b");
});

test("supports keyboard selection, clearing and restoring the selection on blur or escape", () => {
  render(<Example />);
  const input = screen.getByRole("combobox", { name: "Merchant" });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "not found" } });
  expect(screen.getByText("common.noSearchResults")).toBeInTheDocument();
  fireEvent.blur(input);
  expect(input).toHaveValue("Alpha Market");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "Beta" } });
  fireEvent.keyDown(input, { key: "Escape" });
  expect(input).toHaveValue("Alpha Market");
  fireEvent.click(input);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(screen.getByTestId("value")).toBeEmptyDOMElement();
  expect(input).toHaveValue("No merchant");
});

test("disabled controls cannot be changed and missing selections remain visible", () => {
  const onChange = jest.fn();
  const { rerender } = render(<Example initial="removed-id" disabled onChange={onChange} />);
  const input = screen.getByRole("combobox", { name: "Merchant" });
  expect(input).toBeDisabled();
  expect(input).toHaveValue("removed-id");
  rerender(<Example initial="removed-id" onChange={onChange} />);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "beta" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onChange).toHaveBeenCalledWith("b");
});
