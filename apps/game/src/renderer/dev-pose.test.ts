import { describe, expect, test } from 'bun:test';

import { DevPoseError, parseDevPose, torqueMatrix } from './dev-pose.ts';

describe('the dev pose seam (T-028)', () => {
  test('parses the bot, position, yaw, sequence and thread positions', () => {
    expect(
      parseDevPose('1;14.3453,-323.8976,61.7299;0;shotrifleroot;0.5024;1')
    ).toEqual({
      bot: 1,
      imagePosition: 1,
      position: [14.3453, -323.8976, 61.7299],
      rootPosition: 0.5024,
      rootSequence: 'shotrifleroot',
      yaw: 0
    });
  });

  test('reads the optional pitch, image state and image sequence', () => {
    expect(
      parseDevPose('1;1,2,3;0;run;0.25;0.5;0.3;fire;Deactivate')
    ).toMatchObject({
      imageSequence: 'Deactivate',
      imageState: 'fire',
      pitch: 0.3
    });
    expect(
      parseDevPose('1;1,2,3;0;run;0.25;0.5;0.3;fire;Fire;0')
    ).toMatchObject({ imageScale: 0, imageSequence: 'Fire' });
    expect(parseDevPose('1;1,2,3;0;run;0.25;0.5;;;;x')).toBeInstanceOf(
      DevPoseError
    );
    expect(parseDevPose('1;1,2,3;0;run;0.25;0.5;;;')).toEqual({
      bot: 1,
      imagePosition: 0.5,
      position: [1, 2, 3],
      rootPosition: 0.25,
      rootSequence: 'run',
      yaw: 0
    });
    expect(parseDevPose('1;1,2,3;0;run;0.25;0.5;x')).toBeInstanceOf(
      DevPoseError
    );
    expect(parseDevPose('1;1,2,3;0;run;0.25;0.5;0;nothing')).toBeInstanceOf(
      DevPoseError
    );
  });

  test('refuses a text with the wrong shape, a non-integer bot or a thread position outside 0..1', () => {
    for (const bad of [
      '',
      '1;1,2;0;root;0;0',
      '1.5;1,2,3;0;root;0;0',
      '1;1,2,3;x;root;0;0',
      '1;1,2,3;0;;0;0',
      '1;1,2,3;0;root;1.1;0',
      '1;1,2,3;0;root;0;-0.1',
      '1;1,2,3;0;root;0'
    ]) {
      expect(parseDevPose(bad)).toBeInstanceOf(DevPoseError);
    }
  });

  test('prints a yaw of 0 as the identity rotation the original holds, and a quarter turn as Torque would', () => {
    expect([...torqueMatrix([1, 2, 3], 0)]).toEqual([
      1, 0, 0, 1, 0, 1, 0, 2, 0, 0, 1, 3, 0, 0, 0, 1
    ]);

    // Torque's z rotation: column 1 (the forward axis, +Y at yaw 0) turns to -X.
    const quarter = torqueMatrix([0, 0, 0], Math.PI / 2);

    expect(quarter[1]).toBeCloseTo(-1, 12);
    expect(quarter[5]).toBeCloseTo(0, 12);
    expect(quarter[4]).toBeCloseTo(1, 12);
  });
});
