import React, { useEffect, useState } from "react";
import { useLocation } from "react-router";
import Sidebar from "../Sidebar/Sidebar";
import Header from "../Header/Header";
import DashboardSearchContext from "./DashboardSearchContext";
import "./Layout.css";

const Layout = ({ children }) => {
  const [query, setQuery] = useState("");
  const { pathname } = useLocation();

  useEffect(() => {
    setQuery("");
  }, [pathname]);

  return (
    <DashboardSearchContext.Provider value={{ query, setQuery }}>
      <div className="layout">
        <Sidebar />
        <div className="main-content">
          <Header />
          <div className="content">{children}</div>
        </div>
      </div>
    </DashboardSearchContext.Provider>
  );
};

export default Layout;
