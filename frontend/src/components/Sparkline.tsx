import React from 'react';

interface SparklineProps {
  values: number[];
  stroke: string;
  fill?: string;
  secondaryValues?: number[];
  secondaryStroke?: string;
  width?: number;
  height?: number;
}

export const Sparkline: React.FC<SparklineProps> = ({
  values,
  stroke,
  fill,
  secondaryValues,
  secondaryStroke = '#f59e0b',
  width = 78,
  height = 26,
}) => {
  const all = [...values, ...(secondaryValues ?? [])];
  const maxVal = Math.max(1, ...all);

  const buildPath = (arr: number[]) => {
    const pts = arr.length >= 2 ? arr : [0, arr[0] ?? 0];
    return pts
      .map((v, i) => {
        const x = (i / (pts.length - 1)) * width;
        const y = height - 2 - (Math.max(0, v) / maxVal) * (height - 5);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  };

  const mainPath = buildPath(values);

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} fill="none" className="shrink-0">
      {fill && <path d={`${mainPath} L${width} ${height} L0 ${height} Z`} fill={fill} />}
      <path d={mainPath} stroke={stroke} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      {secondaryValues && (
        <path
          d={buildPath(secondaryValues)}
          stroke={secondaryStroke}
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
};
