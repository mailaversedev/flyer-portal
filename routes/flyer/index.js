const express = require("express");

const context = require("./context");

const createJobsRouter = require("./jobs");
const createCreationRouter = require("./creation");
const createCompanyRouter = require("./company");
const createListingRouter = require("./listing");
const createAnswersRouter = require("./answers");
const createEventsRouter = require("./events");
const createSearchRouter = require("./search");

const router = express.Router();

router.use(createJobsRouter(context));
router.use(createEventsRouter(context));
router.use(createCreationRouter(context));
router.use(createCompanyRouter(context));
router.use(createListingRouter(context));
router.use(createSearchRouter(context));
router.use(createAnswersRouter(context));

module.exports = router;
