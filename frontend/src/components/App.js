import React, { Component } from "react";
import RepTracker from "./RepTracker";

export default class App extends Component {
  constructor(props) {
    super(props);
  }

  render() {
    return (
      <div style={{ width: "100%", height: "100%" }}>
        <RepTracker />
      </div>
    );
  }
}