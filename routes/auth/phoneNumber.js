function isValidOptionalPhoneNumber(value) {
  return typeof value === "string" &&
    (value.trim() === "" || /^\+[1-9][0-9]{1,14}$/.test(value.trim()));
}

module.exports = { isValidOptionalPhoneNumber };
