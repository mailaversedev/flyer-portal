import React, { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import "./MerchantSelect.css";

const MerchantSelect = ({
  id,
  value,
  onChange,
  options,
  emptyLabel,
  disabled = false,
  className = "",
}) => {
  const { t } = useTranslation();
  const listId = useId();
  const activeOptionRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const selected = options.find((option) => option.value === value);
  const choices = emptyLabel ? [{ value: "", label: emptyLabel }, ...options] : options;
  const filtered = choices.filter((option) =>
    option.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  useEffect(() => {
    activeOptionRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex]);
  const close = () => {
    setOpen(false);
    setQuery("");
    setActiveIndex(-1);
  };
  const choose = (option) => {
    onChange(option.value);
    close();
  };

  return (
    <div className="merchant-select">
      <input
        id={id}
        className={`merchant-select-input ${className}`}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open && !disabled}
        aria-controls={open && !disabled ? listId : undefined}
        aria-activedescendant={open && filtered[activeIndex] ? `${listId}-${activeIndex}` : undefined}
        autoComplete="off"
        disabled={disabled}
        placeholder={open ? t("common.searchPlaceholder") : emptyLabel}
        value={open ? query : (selected?.label || (value ? value : emptyLabel) || "")}
        onFocus={() => { setOpen(true); setQuery(""); setActiveIndex(-1); }}
        onClick={() => { if (!open) setOpen(true); }}
        onBlur={close}
        onChange={(event) => { setQuery(event.target.value); setActiveIndex(-1); }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) {
              setOpen(true);
              setQuery("");
              setActiveIndex(0);
            } else if (filtered.length) {
              setActiveIndex((index) => event.key === "ArrowDown"
                ? (index + 1) % filtered.length
                : (index <= 0 ? filtered.length - 1 : index - 1));
            }
          } else if (event.key === "Enter" && open) {
            event.preventDefault();
            if (filtered[activeIndex >= 0 ? activeIndex : 0]) {
              choose(filtered[activeIndex >= 0 ? activeIndex : 0]);
            }
          } else if (event.key === "Escape" && open) {
            event.preventDefault();
            close();
          }
        }}
      />
      {open && !disabled && (
        <div className="merchant-select-menu">
          <ul id={listId} role="listbox" className="merchant-select-options">
            {filtered.map((option, index) => (
              <li
                key={option.value}
                id={`${listId}-${index}`}
                role="option"
                ref={index === activeIndex ? activeOptionRef : null}
                aria-selected={option.value === value}
                className={index === activeIndex ? "merchant-select-option active" : "merchant-select-option"}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(option)}
                onMouseEnter={() => setActiveIndex(index)}
              >
                {option.label}
              </li>
            ))}
          </ul>
          {filtered.length === 0 && <div className="merchant-select-empty" role="status">{t("common.noSearchResults")}</div>}
        </div>
      )}
    </div>
  );
};

export default MerchantSelect;
