export interface RoadmapLabelView {
  id: string;
  name: string;
  color: string;
}

export interface RoadmapObjectiveView {
  id: string;
  versionId: string;
  title: string;
  description: string;
  labelId: string | null;
  order: number;
  completed: boolean;
  label: RoadmapLabelView | null;
}

export interface RoadmapVersionView {
  id: string;
  yearId: string;
  name: string;
  order: number;
  targetDate: string | null;
  objectives: RoadmapObjectiveView[];
}

export interface RoadmapYearView {
  id: string;
  year: number;
  versions: RoadmapVersionView[];
}
