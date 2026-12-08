import React from 'react';
import { parseShadowingTokens } from '../utils/sentences';

interface ShadowingSentenceProps {
  text: string;
  className?: string;
  style?: React.CSSProperties;
}

export const ShadowingSentence: React.FC<ShadowingSentenceProps> = ({
  text,
  className = 'shadowing-marked',
  style,
}) => {
  const tokens = parseShadowingTokens(text);

  return (
    <p className={className} style={style}>
      {tokens.map((token, idx) => {
        if (token.type === 'stress') {
          return (
            <strong key={idx} className="shadowing-stress">
              {token.text}
            </strong>
          );
        }
        if (token.type === 'pause') {
          return (
            <React.Fragment key={idx}>
              {' '}
              <span className="shadowing-pause" aria-hidden="true">
                /
              </span>{' '}
            </React.Fragment>
          );
        }
        return <span key={idx}>{token.text}</span>;
      })}
    </p>
  );
};
