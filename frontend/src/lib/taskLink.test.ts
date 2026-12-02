// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { taskPath, taskUrl } from "./taskLink";

const task = { id: 7, projectId: 3, isBacklog: false };
const roadmap = { personal: false, teamBoard: false };

describe("taskPath", () => {
  it("opens a roadmap task in its project", () => {
    expect(taskPath(task, roadmap)).toBe("/projects/3/tasks/7");
  });

  it("opens backlog and Personal Board tasks on their pages", () => {
    expect(taskPath({ ...task, isBacklog: true }, roadmap)).toBe("/backlog?task=7");
    expect(taskPath(task, { ...roadmap, personal: true })).toBe("/board?task=7");
  });

  it("opens a Team Board column's task on the board, and a project's column's task in its project", () => {
    expect(taskPath(task, { ...roadmap, teamBoard: true, phase: { board: { project: null, canEdit: true } } })).toBe("/team-board?task=7");
    expect(taskPath(task, { ...roadmap, teamBoard: true, phase: { board: { project: { id: 3, name: "Apollo", color: null }, canEdit: true } } })).toBe(
      "/projects/3/tasks/7",
    );
  });

  it("makes a full link on this origin", () => {
    expect(taskUrl(task, roadmap)).toBe(`${window.location.origin}/projects/3/tasks/7`);
  });
});
