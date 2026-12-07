import React from "react";
import { useNavigate } from "react-router";
import "./EditableRow.css";

const EditableRow = ({ to, state, className, children }) => {
  const navigate = useNavigate();
  const handleClick = (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
      event.target.closest("a, button, input, select, textarea, label")
    ) {
      return;
    }
    navigate(to, { state });
  };

  return (
    <tr
      className={[className, to && "editable-row"].filter(Boolean).join(" ")}
      onClick={to ? handleClick : undefined}
    >
      {children}
    </tr>
  );
};

export default EditableRow;
